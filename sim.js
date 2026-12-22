// sim.js — Core Simulation, Terrain Modifiers, Destructible Props, Card Burner/Spawner, Building Flip, Combat & AI
import { TILE, SOFT_HAND, MAX_HAND, DRAW_INT, MAX_HEIGHT, TOWER_DEFS, AI_PROFILES, parseSpellEffects } from './data.js';
import { mulberry32, shuffle, generateProceduralMap } from './mapgen.js';

export const getStructDef = (data, id) => data.STRUCTURES[id] || data.CARDS[id];
export const getHeight = (state, gx, gy) => (state?.heights && gx >= 0 && gx < state.cols && gy >= 0 && gy < state.rows) ? state.heights[gy][gx] : 0;

export function isoPos(gx, gy, z = 0) {
  const p = window.ART.gridToIso(gx, gy);
  return { x: p.x, y: p.y - z * ((window.ART && window.ART.ELEV_PX) || 7) };
}

export const isBlocked = (state, gx, gy) => gx < 0 || gx >= state.cols || gy < 0 || gy >= state.rows || !state.land[gy][gx] || state.rocks[gy][gx];
export const isWater = (state, gx, gy) => gx >= 0 && gx < state.cols && gy >= 0 && gy < state.rows && state.water[gy][gx];
export const isRoad = (state, gx, gy) => gx >= 0 && gx < state.cols && gy >= 0 && gy < state.rows && !!state.roads?.[gy]?.[gx];
export const canStepHeight = (state, gx0, gy0, gx1, gy1) => !isBlocked(state, gx1, gy1) && Math.abs(getHeight(state, gx1, gy1) - getHeight(state, gx0, gy0)) <= 1;
const inRect = (gx, gy, r) => gx >= r.gx && gx < r.gx + r.w && gy >= r.gy && gy < r.gy + r.h;
export const isVein = (state, gx, gy) => state.veins.some(v => inRect(gx, gy, v));
export const getBldgAt = (state, gx, gy) => state.buildings.find(b => inRect(gx, gy, b));
export const getTowerAt = (state, gx, gy) => state.mapTowers.find(t => inRect(gx, gy, t));
export const getPropAt = (state, gx, gy) => state.props.find(p => gx >= p.col && gx < p.col + 2 && gy >= p.r && gy < p.r + 2);
const rectsNear = (a, b, pad) => a.gx <= b.gx + b.w - 1 + pad && a.gx + a.w - 1 >= b.gx - pad && a.gy <= b.gy + b.h - 1 + pad && a.gy + a.h - 1 >= b.gy - pad;
export const mineOnVein = (state, foot) => state.veins.some(v => rectsNear(foot, v, 0));

export function sfxAt(state, k, wx, wy, netEv = true) {
  if (window.SFX && state) {
    const p = isoPos(wx / TILE, wy / TILE, getHeight(state, Math.floor(wx / TILE), Math.floor(wy / TILE)));
    window.SFX.playAt(k, p.x, p.y);
  }
  if (netEv && state?.pvpMode === 'host' && state.netEvents.length < 28) {
    state.netEvents.push({ t:'sfx', k, x:Math.round(wx), y:Math.round(wy) });
  }
}

export function addRing(state, x, y, r, color, netEv = true, fill = null, dur = 0.45) {
  state.effects.push({ type:'ring', x, y, r, color, fill, t:0, dur });
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 32) {
    state.netEvents.push({ t:'ring', x:Math.round(x), y:Math.round(y), r, col:color, ...(fill ? { f:fill, d:dur } : {}) });
  }
}

export function addText(state, x, y, text, color, netEv = true) {
  state.effects.push({ type:'text', x, y, text, color, t:0, dur:1.0 });
  if (netEv && state.pvpMode === 'host') state.netEvents.push({ t:'txt', x:Math.round(x), y:Math.round(y), s:text, col:color });
}

export function addBolt(state, x1, y1, x2, y2, color = '#67e8f9', netEv = true) {
  if (state.effects.length < 180) state.effects.push({ type:'bolt', x1, y1, x2, y2, color, t:0, dur:0.22 });
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 36) {
    state.netEvents.push({ t:'bolt', x1:Math.round(x1), y1:Math.round(y1), x2:Math.round(x2), y2:Math.round(y2), col:color });
  }
}

export function spawnDust(state, x, y, netEv = true, count = 7, sizeBase = 7) {
  if (netEv && state.pvpMode === 'host') state.netEvents.push({ t:'dust', x:Math.round(x), y:Math.round(y), c:count, s:sizeBase });
  for (let i = 0; i < count; i++) {
    state.effects.push({
      type:'dust', x: x + (Math.random() - 0.5) * 34, y: y + (Math.random() - 0.5) * 24,
      vx: (Math.random() - 0.5) * 22, vy: -14 - Math.random() * 18, r: sizeBase + Math.random() * sizeBase, t: 0, dur: 0.85 + Math.random() * 0.3
    });
  }
}

export function addDmgNum(state, t, dmg, isB, netEv = true) {
  const v = Math.round(dmg);
  if (v <= 0 || state.effects.length > 150) return;
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 24) {
    state.netEvents.push({ t:'dmg', x:Math.round(t.x), y:Math.round(t.y), v, isB, own:t.owner || 0 });
  }
  const scary = t.owner === state.myId;
  state.effects.push({
    type:'dmg', x: t.x + (Math.random() - 0.5) * 14, y: t.y + (Math.random() - 0.5) * 10, z: isB ? 22 : 10,
    vx: (Math.random() - 0.5) * 12, text: scary ? `-${v}` : `${v}`, color: scary ? '#ff2a43' : '#ffffff',
    scary, big: v >= 24, t: 0, dur: 0.65
  });
}

export function rollShop(data, state) {
  const early = !state || state.time < 60;
  let pool = early ? data.SHOP_WEIGHTS.filter(([id]) => data.CARDS[id] && data.CARDS[id].kind !== 'unit') : data.SHOP_WEIGHTS.filter(([id]) => !!data.CARDS[id]);
  if (!pool.length) pool = data.SHOP_WEIGHTS.filter(([id]) => !!data.CARDS[id]);
  if (!pool.length) return Object.keys(data.CARDS)[0] || null;
  const tot = pool.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * tot;
  for (const [id, w] of pool) { r -= w; if (r <= 0) return id; }
  return pool[0][0];
}

function makePlayerState(data) {
  const deck = data.STARTER_DECK.length ? shuffle(data.STARTER_DECK) : Object.keys(data.CARDS).slice(0, 10);
  return {
    drawPile: deck, discardPile: [], hand: [], drawTimer: 0,
    shop: [rollShop(data, null), rollShop(data, null), rollShop(data, null), rollShop(data, null)].filter(Boolean),
    drawCount: deck.length, discCount: 0, pendingChest: null
  };
}

export function initMatch(data, ui, { mode = null, diff = 'chill', seedOverride = null } = {}) {
  const myId = mode === 'guest' ? 2 : 1, opId = myId === 1 ? 2 : 1;
  if (window.ART?.setLocalOwner) window.ART.setLocalOwner(myId);

  const prof = AI_PROFILES[diff] || AI_PROFILES.chill;
  const seed = seedOverride !== null ? seedOverride : Math.floor(Math.random() * 2147483647);
  const cols = 370, rows = 244;
  const map = generateProceduralMap(seed, cols, rows);
  const { land, rocks, water, roads, heights, depths, veins, towers: rawTowers, props, p1: p1Start, p2: p2Start } = map;

  const mapRng = mulberry32(seed ^ 0x9e3779b9);
  const shuffledBonuses = shuffle(Object.keys(TOWER_DEFS), mapRng);
  const mapTowers = rawTowers.map((t, i) => {
    const bKey = shuffledBonuses[i % shuffledBonuses.length], td = TOWER_DEFS[bKey];
    return { id:i+1, gx:t.gx, gy:t.gy, w:t.w||4, h:t.h||4, rad:4, p1:false, p2:false, bonus:bKey, name:td.name, desc:td.desc };
  });

  const state = {
    cols, rows, ww: cols * TILE, wh: rows * TILE,
    pvpMode: mode, myId, opId, netEvents: [],
    time: 0, over: false, diff, seed, land, rocks, water, roads, heights, depths,
    props, destroyedProps: new Set(),
    gold: { 1: 75, 2: mode ? 75 : prof.startGold },
    income: { 1: 0.6, 2: mode ? 0.6 : prof.baseInc },
    wheat: { 1: 0, 2: 0 }, wheatInc: { 1: 0, 2: 0 },
    stone: { 1: 0, 2: 0 }, stoneInc: { 1: 0, 2: 0 }, stoneTick: 0,
    lumber: { 1: 0, 2: 0 },
    towerBonus: { 1: 0, 2: 0 }, peaceful: { 1: false, 2: false }, drawMult: { 1: 1, 2: 1 },
    bonuses: {
      1:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0 },
      2:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0 }
    },
    veins, mapTowers, chests: [], chestTimer: 60, wildTimer: 25,
    buildings: [], units: [], projectiles: [], effects: [],
    p: { 1: makePlayerState(data), 2: makePlayerState(data) },
    aiPlayTimer: 2.0, aiShopTimer: prof.shopInt, selectedUnits: new Set(), nextId: 1,
    flow: { 1: null, 2: null, timer: 0 }, sh: { cols: 0, rows: 0, buckets: [] }, p1Start, p2Start
  };

  if (mode !== 'guest') {
    for (let i = 0; i < 4; i++) { drawCardToHand(data, state, ui, 1, false); drawCardToHand(data, state, ui, 2, false); }
    const pickBldg = (pref, bType) => data.STRUCTURES[pref] ? pref : Object.keys(data.STRUCTURES).find(k => data.STRUCTURES[k].bType === bType);
    const stB = pickBldg('barracks', 'barracks') || Object.keys(data.STRUCTURES)[0];
    const stE = pickBldg('farm', 'econ');
    const stT = pickBldg('watchtower', 'support');
    if (stB) { placeNear(data, state, 1, stB, p1Start.gx, p1Start.gy); placeNear(data, state, 2, stB, p2Start.gx, p2Start.gy); }
    if (stE) { placeNear(data, state, 1, stE, p1Start.gx - 5, p1Start.gy - 8); placeNear(data, state, 2, stE, p2Start.gx + 5, p2Start.gy - 8); }
    if (stT) { placeNear(data, state, 1, stT, p1Start.gx + 8, p1Start.gy + 1); if (mode === 'host' || prof.startTower) placeNear(data, state, 2, stT, p2Start.gx - 6, p2Start.gy + 1); }
    if (data.UNITS.deer)  for (let i = 0; i < 8; i++) spawnWildlife(data, state, 'deer');
    if (data.UNITS.bear)  for (let i = 0; i < 5; i++) spawnWildlife(data, state, 'bear');
    if (data.UNITS.dryad) for (let i = 0; i < 4; i++) spawnWildlife(data, state, 'dryad');
  }

  if (window.ART.setHeights) window.ART.setHeights(heights, depths);
  const terrainCvs = window.ART.buildTerrain(cols, rows, land, rocks, water, veins, roads, heights, depths);
  if (mode !== 'guest') recomputeFlow(state);
  return { state, terrainCvs };
}

export function giveCardToHand(data, state, ui, owner, id) {
  if (!data.CARDS[id]) return;
  const ps = state.p[owner];
  if (ps.hand.length >= MAX_HAND) {
    ps.discardPile.push(id);
    if (owner === state.myId) addText(state, state.buildings.find(b => b.owner === state.myId)?.x || state.ww / 2, state.buildings.find(b => b.owner === state.myId)?.y || state.wh / 2, 'HAND 15 - BURNED!', '#fb7185');
    return;
  }
  ps.hand.push(id);
  if (owner === state.myId) ui.onHudDirty?.();
}

export function drawCardToHand(data, state, ui, owner, animate = true, ignoreSoftCap = false) {
  const ps = state.p[owner];
  if (!ignoreSoftCap && ps.hand.length >= SOFT_HAND) return false;
  if (ps.drawPile.length === 0) {
    if (ps.discardPile.length === 0) return false;
    ps.drawPile = shuffle(ps.discardPile); ps.discardPile = [];
  }
  const cid = ps.drawPile.pop();
  if (!data.CARDS[cid]) return false;
  if (ps.hand.length >= MAX_HAND) { ps.discardPile.push(cid); if (owner === state.myId) ui.onSfxUI?.('draw'); return false; }
  ps.hand.push(cid);
  if (animate) {
    if (owner === state.myId) { ui.onDrawAnim?.(cid); ui.onSfxUI?.('draw'); }
    else if (state.pvpMode === 'host' && owner === 2) state.netEvents.push({ t:'draw', id:cid });
  }
  if (owner === state.myId) ui.onHudDirty?.();
  return true;
}

export function reorderHandCard(state, owner, fromIdx, toIdx) {
  const hand = state.p[owner]?.hand;
  if (!hand || fromIdx < 0 || fromIdx >= hand.length || toIdx < 0 || toIdx >= hand.length || fromIdx === toIdx) return false;
  const [item] = hand.splice(fromIdx, 1);
  hand.splice(toIdx, 0, item);
  return true;
}

export function burnCardAtBldg(data, state, ui, owner, idx, bldgId) {
  const ps = state.p[owner];
  const b = state.buildings.find(x => x.id === bldgId && x.owner === owner);
  if (!ps || !b || idx < 0 || idx >= ps.hand.length) return false;
  const sd = getStructDef(data, b.cardId);
  if (!sd?.cardBurner) return false;
  const [removedId] = ps.hand.splice(idx, 1);
  const cName = data.CARDS[removedId]?.name || removedId;
  addRing(state, b.x, b.y, Math.max(b.w, b.h) * 0.75, '#fb923c');
  addText(state, b.x, b.y, `REMOVED ${cName}!`, '#fb923c');
  sfxAt(state, 'destroy', b.x, b.y);
  if (owner === state.myId) ui.onHudDirty?.();
  return true;
}

function resolveSpawnCard(data, spec) {
  const s = String(spec || '').trim();
  if (!s) return null;
  if (data.CARDS[s]) return s;
  const low = s.toLowerCase();
  if (low.includes('|')) {
    const opts = s.split('|').map(x => x.trim()).filter(x => !!data.CARDS[x]);
    return opts.length ? opts[Math.floor(Math.random() * opts.length)] : null;
  }
  let pool = [];
  if (low === 'random') pool = Object.keys(data.CARDS);
  else if (low === 'rare') pool = Object.values(data.CARDS).filter(c => c.rare).map(c => c.id);
  else if (low === 'unit' || low === 'spell' || low === 'building') pool = Object.values(data.CARDS).filter(c => c.kind === low).map(c => c.id);
  else if (low === 'shop') pool = data.SHOP_WEIGHTS.map(([id]) => id).filter(id => !!data.CARDS[id]);
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
}

export function findOpenSpot(state, wx, wy) {
  const gx = Math.floor(wx / TILE), gy = Math.floor(wy / TILE);
  if (!isBlocked(state, gx, gy)) return { x: wx, y: wy };
  for (let rad = 1; rad <= 2; rad++) for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
    if (!isBlocked(state, gx + dx, gy + dy)) return { x: (gx + dx + 0.5) * TILE, y: (gy + dy + 0.5) * TILE };
  }
  return null;
}

export function canPlace(data, state, owner, structId, gx, gy, rot = 0) {
  const c = getStructDef(data, structId); if (!c) return { ok:false };
  const w = (rot ? c.h : c.w) || 2, h = (rot ? c.w : c.h) || 2, foot = { gx, gy, w, h };
  let minH = Infinity, maxH = -Infinity;
  const counts = {};

  for (let y = gy; y < gy + h; y++) for (let x = gx; x < gx + w; x++) {
    if (isBlocked(state, x, y) || isWater(state, x, y) || getTowerAt(state, x, y) || getBldgAt(state, x, y)) return { ok:false };
    if (!c.veinHalf && structId !== 'mine' && isVein(state, x, y)) return { ok:false };
    const hz = getHeight(state, x, y);
    if (hz < minH) minH = hz;
    if (hz > maxH) maxH = hz;
    counts[hz] = (counts[hz] || 0) + 1;
  }
  if (maxH - minH > 1) return { ok:false };
  if (state.buildings.some(b => b.owner !== owner && rectsNear(foot, b, 4))) return { ok:false };

  const targetH = (maxH === minH) ? minH : ((counts[maxH] || 0) > (counts[minH] || 0) ? maxH : minH);
  return { ok:true, needsFlatten: maxH !== minH, targetH };
}

export function flattenFootprint(state, gx, gy, w, h, targetH, netEv = true) {
  if (netEv && state.pvpMode === 'host') state.netEvents.push({ t:'flat', gx, gy, w, h, z: targetH });
  for (let y = gy; y < gy + h; y++) for (let x = gx; x < gx + w; x++) {
    if (state.land[y]?.[x]) state.heights[y][x] = targetH;
    const bx = x & ~1, by = y & ~1;
    for (let oy = by; oy < by + 2; oy++) for (let ox = bx; ox < bx + 2; ox++) {
      if (!state.land[oy]?.[ox]) continue;
      if (Math.abs(state.heights[oy][ox] - targetH) <= 1 && !getTowerAt(state, ox, oy) && !isVein(state, ox, oy)) {
        const b = getBldgAt(state, ox, oy);
        if (!b || (b.gx >= gx && b.gx < gx + w && b.gy >= gy && b.gy < gy + h)) state.heights[oy][ox] = targetH;
      }
    }
  }
  if (window.ART?.invalidateArea) window.ART.invalidateArea(gx - 2, gy - 2, gx + w + 2, gy + h + 2);
  state.flow.timer = 0;
}

export function placeBuilding(data, state, owner, structId, gx, gy, free = false, rot = 0) {
  const c = getStructDef(data, structId); if (!c) return false;
  const chk = canPlace(data, state, owner, structId, gx, gy, rot);
  if (!chk.ok) return false;
  const w = (rot ? c.h : c.w) || 2, h = (rot ? c.w : c.h) || 2;
  if (chk.needsFlatten) flattenFootprint(state, gx, gy, w, h, chk.targetH, !free);

  const cx = (gx + w / 2) * TILE, cy = (gy + h / 2) * TILE, hp = c.hp || 200;
  const bObj = {
    id: state.nextId++, owner, cardId: structId, gx, gy, w, h, rot: rot ? 1 : 0, x: cx, y: cy, lvl: 1, hp, maxHp: hp, oh: 0,
    timer: c.interval ? c.interval * 0.35 : 0, cardTimer: 0, atkCd: 0,
    dropT: free ? 1 : 0, dropDur: 0.28, landed: !!free
  };
  state.buildings.push(bObj);
  const wUnit = c.workerUnit || (structId === 'forge' ? 'blacksmith' : (structId === 'quarry' ? 'miner' : ((structId === 'farm' || structId === 'estate') ? 'farmer' : '')));
  const wCount = c.workerUnit ? (c.workerCount || 1) : (structId === 'forge' ? 1 : (structId === 'quarry' ? 2 : 3));
  if (wUnit && data.UNITS[wUnit]) {
    const sx = cx + (wCount === 1 ? (owner === 1 ? 28 : -28) : 0);
    for (let i = 0; i < wCount; i++) spawnUnit(data, state, owner, wUnit, sx, cy, { dmgMult:1, armor:0 }, bObj, false);
  }
  if (!free) { addRing(state, cx, cy, Math.max(w, h) * 0.75, owner === 1 ? '#5eead4' : '#fb7185'); sfxAt(state, 'spawn', cx, cy); }
  state.flow.timer = 0;
  return true;
}

function placeNear(data, state, owner, structId, gx, gy) {
  if (placeBuilding(data, state, owner, structId, gx, gy, true)) return true;
  for (let rad = 1; rad <= 12; rad++) for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
    if (Math.abs(dx) !== rad && Math.abs(dy) !== rad) continue;
    if (placeBuilding(data, state, owner, structId, gx + dx, gy + dy, true)) return true;
  }
  return false;
}

function buildFlow(state, targetOwner) {
  const { cols: COLS, rows: ROWS } = state;
  const dist = new Int16Array(COLS * ROWS).fill(-1), q = new Int32Array(COLS * ROWS);
  let head = 0, tail = 0;
  for (const b of state.buildings) if (b.owner === targetOwner)
    for (let y = b.gy; y < b.gy + b.h; y++) for (let x = b.gx; x < b.gx + b.w; x++) {
      const idx = y * COLS + x; if (dist[idx] === -1) { dist[idx] = 0; q[tail++] = idx; }
    }
  while (head < tail) {
    const idx = q[head++], d = dist[idx], x = idx % COLS, y = (idx / COLS) | 0, h0 = state.heights[y][x];
    if (x+1 < COLS && state.land[y][x+1] && !state.rocks[y][x+1] && Math.abs(state.heights[y][x+1]-h0)<=1 && dist[idx+1] === -1) { dist[idx+1] = d+1; q[tail++] = idx+1; }
    if (x-1 >= 0   && state.land[y][x-1] && !state.rocks[y][x-1] && Math.abs(state.heights[y][x-1]-h0)<=1 && dist[idx-1] === -1) { dist[idx-1] = d+1; q[tail++] = idx-1; }
    if (y+1 < ROWS && state.land[y+1][x] && !state.rocks[y+1][x] && Math.abs(state.heights[y+1][x]-h0)<=1 && dist[idx+COLS] === -1) { dist[idx+COLS] = d+1; q[tail++] = idx+COLS; }
    if (y-1 >= 0   && state.land[y-1][x] && !state.rocks[y-1][x] && Math.abs(state.heights[y-1][x]-h0)<=1 && dist[idx-COLS] === -1) { dist[idx-COLS] = d+1; q[tail++] = idx-COLS; }
  }
  return dist;
}
export function recomputeFlow(state) { state.flow[1] = buildFlow(state, 2); state.flow[2] = buildFlow(state, 1); }

const adjBldgs = (state, b, fn) => state.buildings.filter(o => o.owner === b.owner && o.id !== b.id && rectsNear(b, o, 2) && (!fn || fn(o)));

const SH_CELL = 80;
function buildSpatialGrid(state) {
  const sh = state.sh;
  sh.cols = Math.ceil(state.ww / SH_CELL) + 1;
  sh.rows = Math.ceil(state.wh / SH_CELL) + 1;
  const total = sh.cols * sh.rows;
  if (sh.buckets.length !== total) sh.buckets = Array.from({ length: total }, () => []);
  else for (let i = 0; i < total; i++) sh.buckets[i].length = 0;
  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i];
    const cx = Math.max(0, Math.min(sh.cols - 1, (u.x / SH_CELL) | 0));
    const cy = Math.max(0, Math.min(sh.rows - 1, (u.y / SH_CELL) | 0));
    sh.buckets[cy * sh.cols + cx].push(i);
  }
}

function findNearestEnemyUnit(state, x, y, maxR, myOwner, skipWild = true) {
  const sh = state.sh;
  const cx0 = Math.max(0, ((x - maxR) / SH_CELL) | 0), cx1 = Math.min(sh.cols - 1, ((x + maxR) / SH_CELL) | 0);
  const cy0 = Math.max(0, ((y - maxR) / SH_CELL) | 0), cy1 = Math.min(sh.rows - 1, ((y + maxR) / SH_CELL) | 0);
  let best = null, bestD2 = maxR * maxR;
  for (let cy = cy0; cy <= cy1; cy++) {
    const rowOff = cy * sh.cols;
    for (let cx = cx0; cx <= cx1; cx++) {
      const bkt = sh.buckets[rowOff + cx];
      for (let k = 0; k < bkt.length; k++) {
        const e = state.units[bkt[k]];
        if (e.owner === myOwner || (skipWild && e.owner === 3)) continue;
        const dx = e.x - x, dy = e.y - y, d2 = dx * dx + dy * dy;
        if (d2 <= bestD2) { bestD2 = d2; best = e; }
      }
    }
  }
  return best;
}

export function spawnUnit(data, state, owner, unitId, x, y, bonus = { dmgMult:1, armor:0 }, homeBldg = null, fromCard = false) {
  const def = data.UNITS[unitId]; if (!def) return;
  const bns = state.bonuses[owner] || { hpMult:1, armor:0, overheal:0 };
  let ux = Math.max(TILE * 2, Math.min(state.ww - TILE * 2, x + (Math.random() - 0.5) * 22));
  let uy = Math.max(TILE * 2, Math.min(state.wh - TILE * 2, y + (Math.random() - 0.5) * 22));
  if (!def.flying && isBlocked(state, Math.floor(ux / TILE), Math.floor(uy / TILE))) { ux = x; uy = y; }
  const maxHp = Math.round(def.hp * (def.worker ? 1 : bns.hpMult));
  state.units.push({
    id: state.nextId++, owner, unitId, x: ux, y: uy, hp: maxHp, maxHp,
    oh: def.worker ? 0 : bns.overheal,
    dmg: Math.round(def.dmg * bonus.dmgMult), armor: def.armor + bonus.armor + (def.worker ? 0 : bns.armor),
    atkCd: Math.random() * 0.2, bannerTimer: 0, slowTimer: 0, burnTimer: 0, burnDps: 0, burnTick: 0, burnOwner: 0,
    charmTimer: 0, charmOrigOwner: 0, workCd: 0, inWater: false, onRoad: false,
    facing: owner === 1 ? 1 : -1, walkPhase: Math.random() * 6, order: null,
    homeId: homeBldg ? homeBldg.id : null, homeX: homeBldg ? homeBldg.x : ux, homeY: homeBldg ? homeBldg.y : uy,
    wanderX: ux, wanderY: uy, wanderTimer: Math.random() * 2,
    dropT: fromCard ? 0 : 1, dropDur: 0.28, landed: !fromCard
  });
}

function spawnWildlife(data, state, kind) {
  const def = data.UNITS[kind]; if (!def) return;
  for (let i = 0; i < 40; i++) {
    const gx = 12 + Math.floor(Math.random() * Math.max(10, state.cols - 24)), gy = 12 + Math.floor(Math.random() * Math.max(10, state.rows - 24));
    if (state.land[gy]?.[gx] && !state.rocks[gy][gx] && !state.water[gy][gx] && !getBldgAt(state, gx, gy) && !getTowerAt(state, gx, gy)) {
      const wx = (gx + 0.5) * TILE, wy = (gy + 0.5) * TILE;
      state.units.push({
        id: state.nextId++, owner: 3, unitId: kind, x: wx, y: wy, homeX: wx, homeY: wy,
        hp: def.hp, maxHp: def.hp, oh: 0, dmg: def.dmg, armor: def.armor,
        atkCd: 0, bannerTimer: 0, slowTimer: 0, burnTimer: 0, burnDps: 0, burnTick: 0, burnOwner: 0,
        charmTimer: 0, charmOrigOwner: 0, inWater: false, onRoad: false,
        facing: Math.random() < 0.5 ? 1 : -1, walkPhase: Math.random() * 6, order: null,
        fleeTimer: 0, aggroId: null, wanderTimer: Math.random() * 3, dropT: 1, dropDur: 0.28, landed: true
      });
      return;
    }
  }
}

export function killPropById(state, propId, creditOwner = 0, netEv = true, showFx = true) {
  const idx = state.props.findIndex(p => p.id === propId);
  if (idx === -1) return null;
  const prop = state.props.splice(idx, 1)[0];
  state.destroyedProps.add(prop.id);
  for (const [x, y] of prop.subs) if (state.rocks[y]) state.rocks[y][x] = false;
  if (window.ART?.invalidateArea) window.ART.invalidateArea(prop.col, prop.r, prop.col + 2, prop.r + 2);
  state.flow.timer = 0;
  if (netEv && state.pvpMode === 'host') state.netEvents.push({ t:'propKill', id: prop.id });

  if (showFx) {
    spawnDust(state, prop.x, prop.y, netEv, 5, 5);
    sfxAt(state, 'destroy', prop.x, prop.y, netEv);
    if (creditOwner === 1 || creditOwner === 2) {
      if (prop.lumber > 0) {
        state.lumber[creditOwner] += prop.lumber;
        addText(state, prop.x, prop.y, `+${prop.lumber} Lumber`, '#a3e635', netEv);
      }
      if (prop.stone > 0) {
        state.stone[creditOwner] += prop.stone;
        addText(state, prop.x, prop.y, `+${prop.stone} Stone`, '#cbd5e1', netEv);
      }
    }
  }
  return prop;
}

function applyPropDmg(state, prop, raw, cls, ap, attOwner = 0) {
  const bns = state.bonuses[attOwner] || { dmg:1, siege:1 };
  let d = raw * bns.dmg * ((cls === 'siege' || cls === 'titan') ? (prop.kind === 'tree' ? 1.25 : 1.65) : 1.0);
  if (!ap && prop.armor) d = Math.max(2, d - prop.armor);
  prop.hp -= d;
  if (attOwner === 1 || attOwner === 2) prop.lastHitOwner = attOwner;
  addDmgNum(state, prop, d, true);
  sfxAt(state, cls === 'siege' || cls === 'titan' ? 'boom' : 'hit', prop.x, prop.y);
  if (prop.hp <= 0) killPropById(state, prop.id, prop.lastHitOwner || attOwner, true, true);
}

const clsMult = (a, d) => ((a==='swarm'&&(d==='ranged'||d==='siege'))||(a==='armored'&&d==='swarm')||(a==='ranged'&&d==='armored')) ? 1.35 : 1.0;

function dealRaw(t, raw) {
  let rem = raw;
  if (t.oh > 0) { const ab = Math.min(t.oh, rem); t.oh -= ab; rem -= ab; }
  t.hp -= rem;
}

function applyBurn(state, u, dps, dur, attOwner = 0) {
  if (!u || u.hp <= 0 || dps <= 0 || dur <= 0 || u.inWater) return;
  u.burnDps = Math.max(u.burnDps || 0, dps);
  u.burnTimer = Math.max(u.burnTimer || 0, dur);
  if (attOwner === 1 || attOwner === 2) u.burnOwner = attOwner;
}

function applyDmg(data, state, t, raw, cls, ap, isB, attOwner = 0, playSfx = true, attUnit = null, burnDps = 0, burnDur = 0) {
  const bns = state.bonuses[attOwner] || { dmg:1, siege:1 };
  let d;
  if (isB) d = raw * bns.dmg * (cls==='siege'||cls==='titan' ? 1.65 : 1.0) * bns.siege;
  else { d = raw * bns.dmg * clsMult(cls, data.UNITS[t.unitId]?.cls || 'swarm'); if (!ap) d = Math.max(2, d - t.armor); }
  dealRaw(t, d); addDmgNum(state, t, d, isB);
  if (!isB) {
    if (attUnit && burnDps <= 0) { const aDef = data.UNITS[attUnit.unitId]; if (aDef && aDef.burnDps > 0) { burnDps = aDef.burnDps; burnDur = aDef.burnDur || 4; } }
    if (burnDps > 0) applyBurn(state, t, burnDps, burnDur || 4, attOwner);
  }
  if (!isB && t.owner === 3) {
    if (attOwner === 1 || attOwner === 2) t.lastHitOwner = attOwner;
    if (attUnit) { if (t.unitId === 'deer') t.fleeTimer = 3.5; else t.aggroId = attUnit.id; }
  }
  if (isB && attUnit && state.bonuses[t.owner]?.thorns > 0 && (data.UNITS[attUnit.unitId]?.range || 0) <= 40) {
    const refl = d * state.bonuses[t.owner].thorns;
    dealRaw(attUnit, refl); addDmgNum(state, attUnit, refl, false);
  }
  if (playSfx) sfxAt(state, cls === 'siege' || cls === 'titan' ? 'boom' : 'hit', t.x, t.y);
}

function triggerChainLightning(data, state, startTgt, isBStart, baseDmg, attOwner, chains = 2, range = 130, mult = 0.75) {
  if (!state.sh.cols) buildSpatialGrid(state);
  const sh = state.sh, hitIds = new Set([startTgt.id]);
  const shockWater = (src) => {
    if (!src || !src.inWater) return;
    let bolts = 0;
    for (const e of state.units) {
      if (e.owner === attOwner || e.owner === 3 || !e.inWater || data.UNITS[e.unitId]?.flying || hitIds.has(e.id)) continue;
      hitIds.add(e.id);
      applyDmg(data, state, e, baseDmg * mult, 'ranged', true, false, attOwner, false);
      if (bolts++ < 10) addBolt(state, src.x, src.y, e.x, e.y, '#38bdf8');
      else addRing(state, e.x, e.y, 0.75, '#38bdf8', true, '#38bdf8', 0.22);
    }
  };
  if (!isBStart) shockWater(startTgt);
  let cur = startTgt, curDmg = baseDmg;
  for (let step = 0; step < chains; step++) {
    curDmg *= mult;
    const cx0 = Math.max(0, ((cur.x - range) / SH_CELL) | 0), cx1 = Math.min(sh.cols - 1, ((cur.x + range) / SH_CELL) | 0);
    const cy0 = Math.max(0, ((cur.y - range) / SH_CELL) | 0), cy1 = Math.min(sh.rows - 1, ((cur.y + range) / SH_CELL) | 0);
    let next = null, bestD2 = range * range;
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      for (const ui of sh.buckets[cy * sh.cols + cx]) {
        const e = state.units[ui];
        if (e.owner === attOwner || e.owner === 3 || e.hp <= 0 || hitIds.has(e.id)) continue;
        const dx = e.x - cur.x, dy = e.y - cur.y, d2 = dx * dx + dy * dy;
        if (d2 <= bestD2) { bestD2 = d2; next = e; }
      }
    }
    if (!next) break;
    hitIds.add(next.id);
    addBolt(state, cur.x, cur.y, next.x, next.y, '#67e8f9');
    applyDmg(data, state, next, curDmg, 'ranged', true, false, attOwner, false);
    shockWater(next);
    cur = next;
  }
}

export function applyCrater(data, state, wx, wy, rad, levels = 1, netEv = true, attOwner = 0) {
  const lv = Math.max(1, Math.round(levels || 1));
  if (netEv && state.pvpMode === 'host') state.netEvents.push({ t:'crater', x:Math.round(wx), y:Math.round(wy), r:Math.round(rad), lv });
  const gx0 = Math.max(2, Math.floor((wx - rad) / TILE) & ~1), gx1 = Math.min(state.cols - 4, Math.ceil((wx + rad) / TILE) | 1);
  const gy0 = Math.max(2, Math.floor((wy - rad) / TILE) & ~1), gy1 = Math.min(state.rows - 4, Math.ceil((wy + rad) / TILE) | 1);
  let changed = false;

  for (let r = gy0; r <= gy1; r += 2) for (let col = gx0; col <= gx1; col += 2) {
    if (Math.hypot((col + 1) * TILE - wx, (r + 1) * TILE - wy) > rad) continue;
    const pts = [[col, r], [col + 1, r], [col, r + 1], [col + 1, r + 1]];
    if (!pts.some(([x, y]) => state.land[y]?.[x])) continue;
    if (pts.some(([x, y]) => getBldgAt(state, x, y) || getTowerAt(state, x, y) || isVein(state, x, y))) continue;

    let maxZ = 0;
    for (const [x, y] of pts) if (state.land[y]?.[x]) maxZ = Math.max(maxZ, state.heights[y][x]);
    if (maxZ - lv >= 2) {
      for (const [x, y] of pts) if (state.land[y]?.[x]) state.heights[y][x] = Math.max(2, state.heights[y][x] - lv);
    } else {
      for (const [x, y] of pts) { state.land[y][x] = false; state.water[y][x] = false; state.roads[y][x] = false; state.rocks[y][x] = false; }
      const pr = getPropAt(state, col, r);
      if (pr) killPropById(state, pr.id, 0, netEv, false);
    }
    changed = true;
  }
  if (!changed) return;
  if (window.ART?.invalidateArea) window.ART.invalidateArea(gx0 - 2, gy0 - 2, gx1 + 2, gy1 + 2);
  state.flow.timer = 0;

  if (state.pvpMode !== 'guest') {
    for (const u of state.units) {
      if (u.hp <= 0 || data.UNITS[u.unitId]?.flying) continue;
      if (!state.land[Math.floor(u.y / TILE)]?.[Math.floor(u.x / TILE)]) {
        if (u.owner === 3 && (attOwner === 1 || attOwner === 2)) u.lastHitOwner = attOwner;
        u.hp = 0; addText(state, u.x, u.y, 'FELL!', '#fb7185');
      }
    }
  }
}

export function applyRaise(state, wx, wy, rad, levels = 1, netEv = true) {
  const lv = Math.max(1, Math.round(levels || 1));
  if (netEv && state.pvpMode === 'host') state.netEvents.push({ t:'raise', x:Math.round(wx), y:Math.round(wy), r:Math.round(rad), lv });
  const gx0 = Math.max(2, Math.floor((wx - rad) / TILE) & ~1), gx1 = Math.min(state.cols - 4, Math.ceil((wx + rad) / TILE) | 1);
  const gy0 = Math.max(2, Math.floor((wy - rad) / TILE) & ~1), gy1 = Math.min(state.rows - 4, Math.ceil((wy + rad) / TILE) | 1);
  let changed = false;

  for (let r = gy0; r <= gy1; r += 2) for (let col = gx0; col <= gx1; col += 2) {
    if (Math.hypot((col + 1) * TILE - wx, (r + 1) * TILE - wy) > rad) continue;
    const pts = [[col, r], [col + 1, r], [col, r + 1], [col + 1, r + 1]];
    if (pts.some(([x, y]) => getBldgAt(state, x, y) || getTowerAt(state, x, y) || isVein(state, x, y))) continue;

    const anyLand = pts.some(([x, y]) => state.land[y]?.[x]);
    if (!anyLand) {
      const targetZ = Math.min(MAX_HEIGHT, 2 + lv - 1);
      for (const [x, y] of pts) {
        state.land[y][x] = true; state.water[y][x] = false; state.roads[y][x] = false; state.rocks[y][x] = false;
        state.heights[y][x] = targetZ; state.depths[y][x] = 2;
      }
    } else {
      for (const [x, y] of pts) {
        if (!state.land[y][x]) {
          state.land[y][x] = true; state.water[y][x] = false; state.roads[y][x] = false; state.rocks[y][x] = false;
          state.heights[y][x] = Math.min(MAX_HEIGHT, 2 + lv - 1); state.depths[y][x] = 2;
        } else {
          const nz = Math.min(MAX_HEIGHT, state.heights[y][x] + lv);
          state.heights[y][x] = nz;
          if (state.water[y][x] && nz >= 2) state.water[y][x] = false;
        }
      }
    }
    changed = true;
  }
  if (!changed) return;
  if (window.ART?.invalidateArea) window.ART.invalidateArea(gx0 - 2, gy0 - 2, gx1 + 2, gy1 + 2);
  state.flow.timer = 0;
}

export function deployCard(data, state, ui, owner, cardId, wx, wy, exactGx = null, exactGy = null, rot = 0) {
  const c = data.CARDS[cardId]; if (!c) return false;
  if (c.kind === 'building') {
    const sId = c.structure || cardId, sc = getStructDef(data, sId) || c;
    const bw = (rot ? sc.h : sc.w) || 2, bh = (rot ? sc.w : sc.h) || 2;
    const gx = exactGx !== null ? exactGx : Math.floor(wx / TILE - (bw - 1) / 2);
    const gy = exactGy !== null ? exactGy : Math.floor(wy / TILE - (bh - 1) / 2);
    return placeBuilding(data, state, owner, sId, gx, gy, false, rot);
  }
  if (c.kind === 'unit') {
    if (!data.UNITS[c.unit]) return false;
    let sx = wx, sy = wy;
    if (!data.UNITS[c.unit].flying) { const open = findOpenSpot(state, wx, wy); if (!open) return false; sx = open.x; sy = open.y; }
    for (let i = 0; i < (c.count || 1); i++) spawnUnit(data, state, owner, c.unit, sx, sy, { dmgMult:1, armor:0 }, null, true);
    addRing(state, sx, sy, 1.8, c.rare ? '#f5c451' : (c.titan ? '#c4b5fd' : '#67e8f9'));
    sfxAt(state, c.titan ? 'levelup' : 'spawn', sx, sy);
    return true;
  }
  if (c.kind === 'spell') {
    const effs = parseSpellEffects(c), rad = c.radius || 90;
    if (effs.has('damage')) {
      const bCol = c.freeze ? '#67e8f9' : (c.burnDps ? '#fb923c' : '#fb7185');
      addRing(state, wx, wy, rad / TILE, bCol, true, bCol, 0.32);
      sfxAt(state, c.freeze ? 'frost' : 'boom', wx, wy);
      for (const u of state.units) if (u.owner !== owner && Math.hypot(u.x - wx, u.y - wy) <= rad) {
        applyDmg(data, state, u, c.dmg || 80, 'siege', true, false, owner, false);
        if (c.freeze) u.slowTimer = Math.max(u.slowTimer, c.freeze);
        if (c.burnDps > 0) applyBurn(state, u, c.burnDps, c.burnDur || 4, owner);
      }
      for (const b of state.buildings) if (b.owner !== owner && Math.hypot(b.x - wx, b.y - wy) <= rad) applyDmg(data, state, b, (c.dmg || 80) * 0.5, 'siege', true, true, owner, false);
      for (let pi = state.props.length - 1; pi >= 0; pi--) {
        const pr = state.props[pi];
        if (Math.hypot(pr.x - wx, pr.y - wy) <= rad) applyPropDmg(state, pr, (c.dmg || 80) * 0.65, 'siege', true, owner);
      }
    }
    if (effs.has('crater')) {
      const lv = effs.get('crater') ?? c.craterVal ?? c.levels ?? 1;
      if (!effs.has('damage')) { addRing(state, wx, wy, rad / TILE, '#d97706', true, '#78350f', 0.35); sfxAt(state, 'boom', wx, wy); }
      applyCrater(data, state, wx, wy, rad, lv, true, owner);
    }
    if (effs.has('raise')) {
      const lv = effs.get('raise') ?? c.raiseVal ?? c.levels ?? 1;
      addRing(state, wx, wy, rad / TILE, '#a3e635', true, '#4ade80', 0.35); sfxAt(state, 'place', wx, wy);
      applyRaise(state, wx, wy, rad, lv, true);
    }
    if (effs.has('lightning')) {
      buildSpatialGrid(state);
      const tgt = findNearestEnemyUnit(state, wx, wy, rad, owner, true);
      addRing(state, wx, wy, rad / TILE, '#67e8f9'); sfxAt(state, 'frost', wx, wy);
      const dmg = c.dmg || 70;
      if (tgt) {
        addBolt(state, wx, wy, tgt.x, tgt.y, '#67e8f9');
        applyDmg(data, state, tgt, dmg, 'ranged', true, false, owner, false);
        triggerChainLightning(data, state, tgt, false, dmg, owner, c.chain || 2, c.chainRange || 130, c.chainMult || 0.75);
      } else if (isWater(state, Math.floor(wx / TILE), Math.floor(wy / TILE))) {
        triggerChainLightning(data, state, { id:-1, x:wx, y:wy, inWater:true }, false, dmg, owner, 0, c.chainRange || 130, c.chainMult || 0.75);
      }
    }
    if (effs.has('freeze') && !effs.has('damage')) {
      addRing(state, wx, wy, rad / TILE, '#67e8f9', true, '#67e8f9', 0.30); sfxAt(state, 'frost', wx, wy);
      for (const u of state.units) if (u.owner !== owner && Math.hypot(u.x - wx, u.y - wy) <= rad) u.slowTimer = Math.max(u.slowTimer, c.freeze || c.dur || 4);
    }
    if (effs.has('burn') && !(effs.has('damage') && c.burnDps > 0)) {
      if (!effs.has('damage')) { addRing(state, wx, wy, rad / TILE, '#fb923c', true, '#fb923c', 0.28); sfxAt(state, 'boom', wx, wy); }
      for (const u of state.units) if (u.owner !== owner && Math.hypot(u.x - wx, u.y - wy) <= rad) applyBurn(state, u, c.burnDps || 12, c.burnDur || c.dur || 5, owner);
    }
    if (effs.has('convert')) {
      addRing(state, wx, wy, rad / TILE, '#c084fc'); sfxAt(state, 'levelup', wx, wy);
      let cnt = 0;
      for (const u of state.units) if (u.owner !== owner && Math.hypot(u.x - wx, u.y - wy) <= rad) {
        if (!(u.charmTimer > 0)) u.charmOrigOwner = u.owner;
        u.owner = owner; u.charmTimer = c.dur ? c.dur : 0;
        u.order = null; u.aggroId = null; u.stallT = 0; u.facing = owner === 1 ? 1 : -1;
        state.selectedUnits.delete(u.id); cnt++;
      }
      if (cnt > 0) addText(state, wx, wy, `CONVERTED ${cnt}!`, '#c084fc');
    }
    if (effs.has('buff') || effs.has('chrono')) {
      addRing(state, wx, wy, rad / TILE, effs.has('chrono') ? '#c4b5fd' : '#f5c451'); sfxAt(state, 'levelup', wx, wy);
      for (const u of state.units) if (u.owner === owner && Math.hypot(u.x - wx, u.y - wy) <= rad) u.bannerTimer = Math.max(u.bannerTimer, c.dur || 8);
      if (effs.has('chrono')) for (const b of state.buildings) if (b.owner === owner) {
        const sd = getStructDef(data, b.cardId); if (sd?.bType === 'barracks') b.timer = sd.interval || 8;
      }
    }
    if (effs.has('repair')) {
      addRing(state, wx, wy, rad / TILE, '#4ade80'); sfxAt(state, 'heal', wx, wy);
      for (const b of state.buildings) if (b.owner === owner && Math.hypot(b.x - wx, b.y - wy) <= rad) b.hp = Math.min(b.maxHp, b.hp + (c.heal || 150));
    }
    if (effs.has('draw')) {
      const cnt = c.drawCount || 2;
      addRing(state, wx, wy, 1.4, '#4ade80'); addText(state, wx, wy, `+${cnt} CARDS!`, '#4ade80'); sfxAt(state, 'levelup', wx, wy);
      for (let i = 0; i < cnt; i++) drawCardToHand(data, state, ui, owner, true, true);
    }
    return true;
  }
  return false;
}

export function playHandCard(data, state, ui, owner, idx, wx, wy, exactGx = null, exactGy = null, rot = 0) {
  const ps = state.p[owner];
  if (!ps || idx < 0 || idx >= ps.hand.length) return false;
  const playedId = ps.hand.splice(idx, 1)[0];
  if (deployCard(data, state, ui, owner, playedId, wx, wy, exactGx, exactGy, rot)) {
    const c = data.CARDS[playedId];
    if (c?.exhaust) addText(state, wx, wy + 18, 'EXHAUSTED', '#fb923c');
    else ps.discardPile.push(playedId);
    if (owner === state.myId) ui.onHudDirty?.();
    return true;
  }
  ps.hand.splice(idx, 0, playedId);
  return false;
}

function clampGroundUnit(state, u, def, prevX = u.x, prevY = u.y) {
  if (def.flying) return;
  const pgx = Math.floor(prevX / TILE), pgy = Math.floor(prevY / TILE);
  const gx0 = Math.floor(u.x / TILE), gy0 = Math.floor(u.y / TILE);
  const cliff = (nx, ny) => isBlocked(state, nx, ny) || (!isBlocked(state, pgx, pgy) && Math.abs(getHeight(state, nx, ny) - getHeight(state, pgx, pgy)) > 1);
  if (cliff(gx0, gy0)) {
    if (!cliff(gx0, pgy)) u.y = prevY;
    else if (!cliff(pgx, gy0)) u.x = prevX;
    else if (!cliff(pgx, pgy)) { u.x = prevX; u.y = prevY; }
    else { const open = findOpenSpot(state, u.x, u.y); if (open) { u.x = open.x; u.y = open.y; } }
  }
  const gx = Math.floor(u.x / TILE), gy = Math.floor(u.y / TILE), ch = getHeight(state, gx, gy);
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
    const rx = gx + ox, ry = gy + oy;
    if (isBlocked(state, rx, ry) || Math.abs(getHeight(state, rx, ry) - ch) > 1) {
      const cx = Math.max(rx * TILE, Math.min(u.x, (rx + 1) * TILE));
      const cy = Math.max(ry * TILE, Math.min(u.y, (ry + 1) * TILE));
      const dx = u.x - cx, dy = u.y - cy, d = Math.hypot(dx, dy);
      if (d < def.r && d > 0.001) { u.x += (dx / d) * (def.r - d); u.y += (dy / d) * (def.r - d); }
    }
  }
}

function aiTryPlayCard(data, state, ui, cardId, prof) {
  const c = data.CARDS[cardId], aiB = state.buildings.filter(b => b.owner === 2);
  if (!c || !aiB.length) return false;
  const minX = Math.round(state.cols * prof.minXFrac);
  if (c.kind === 'building') {
    const sId = c.structure || cardId, sc = getStructDef(data, sId) || c;
    if (sc.veinHalf || sId === 'mine') {
      const veins = state.veins.filter(v => v.gx >= minX && canPlace(data, state, 2, sId, v.gx, v.gy).ok);
      if (veins.length) { const v = veins[Math.floor(Math.random() * veins.length)]; return placeBuilding(data, state, 2, sId, v.gx, v.gy); }
    }
    const anchors = [...aiB];
    if (state.diff !== 'chill') {
      const openT = state.mapTowers.filter(mt => !mt.p2 && mt.gx >= minX);
      if (openT.length && Math.random() < 0.45) anchors.unshift(openT[Math.floor(Math.random() * openT.length)]);
    }
    for (let i = 0; i < 28; i++) {
      const anc = anchors[Math.floor(Math.random() * anchors.length)];
      const gx = anc.gx + Math.floor(Math.random() * 16) - 8, gy = anc.gy + Math.floor(Math.random() * 16) - 8;
      if (gx >= minX && canPlace(data, state, 2, sId, gx, gy).ok) return placeBuilding(data, state, 2, sId, gx, gy);
    }
    return false;
  }
  if (c.kind === 'unit') {
    const front = aiB.reduce((a, b) => a.gx < b.gx ? a : b);
    const threat = state.units.find(u => u.owner === 1 && u.x > front.x - 280);
    if (threat) return deployCard(data, state, ui, 2, cardId, Math.min(state.ww - TILE * 8, threat.x + 80), threat.y);
    const laneY = [0.21, 0.50, 0.79][Math.floor(Math.random() * 3)] * state.rows * TILE;
    return deployCard(data, state, ui, 2, cardId, Math.max(front.x - 140, minX * TILE), laneY + (Math.random() - 0.5) * 40);
  }
  if (c.kind === 'spell') {
    const effs = parseSpellEffects(c);
    if (effs.has('damage') || effs.has('burn') || effs.has('convert') || effs.has('freeze') || effs.has('lightning') || effs.has('crater')) {
      const pu = state.units.filter(u => u.owner === 1);
      const tgt = pu.length ? pu[Math.floor(Math.random() * pu.length)] : (effs.has('damage') ? state.buildings.find(b => b.owner === 1) : null);
      return tgt ? deployCard(data, state, ui, 2, cardId, tgt.x, tgt.y) : false;
    }
    if (effs.has('raise')) {
      const au = state.units.find(u => u.owner === 2 && !data.UNITS[u.unitId]?.worker);
      return deployCard(data, state, ui, 2, cardId, au ? au.x - 40 : aiB[0].x - 60, au ? au.y : aiB[0].y);
    }
    if (effs.has('buff') || effs.has('chrono')) { const au = state.units.find(u => u.owner === 2 && !data.UNITS[u.unitId]?.worker); return au ? deployCard(data, state, ui, 2, cardId, au.x, au.y) : false; }
    if (effs.has('repair')) { const h = aiB.find(b => b.hp < b.maxHp * 0.85); return h ? deployCard(data, state, ui, 2, cardId, h.x, h.y) : false; }
    if (effs.has('draw')) return deployCard(data, state, ui, 2, cardId, aiB[0].x, aiB[0].y);
  }
  return false;
}

function updateAI(data, state, ui, dt) {
  const prof = AI_PROFILES[state.diff], aiB = state.buildings.filter(b => b.owner === 2), ps = state.p[2];
  if (!aiB.length) return;
  const aiSlow = Math.max(0.25, state.drawMult?.[2] ?? 1);
  if (ps.hand.length < SOFT_HAND && (ps.drawTimer += dt * aiSlow) >= prof.drawInt) { ps.drawTimer -= prof.drawInt; drawCardToHand(data, state, ui, 2, false); }
  if ((state.aiPlayTimer -= dt) <= 0 && ps.hand.length > 0) {
    state.aiPlayTimer = prof.playInt * (0.8 + Math.random() * 0.4);
    let played = false;
    for (let i = 0; i < ps.hand.length; i++) if (aiTryPlayCard(data, state, ui, ps.hand[i], prof)) {
      const id = ps.hand.splice(i, 1)[0];
      if (!data.CARDS[id]?.exhaust) ps.discardPile.push(id);
      played = true; break;
    }
    if (!played) ps.discardPile.push(ps.hand.shift());
  }
  if ((state.aiShopTimer -= dt) <= 0) {
    state.aiShopTimer = prof.shopInt * (0.8 + Math.random() * 0.4);
    const aff = data.SHOP_WEIGHTS.map(([id]) => id).filter(id => data.CARDS[id] && state.gold[2] >= data.CARDS[id].cost && (state.time >= 60 || data.CARDS[id].kind !== 'unit'));
    if (aff.length) { const pick = aff[Math.floor(Math.random() * aff.length)]; state.gold[2] -= data.CARDS[pick].cost; giveCardToHand(data, state, ui, 2, pick); }
  }
}

export function stepSimulation(data, state, ui, rawDt, speedMult) {
  if (state.pvpMode === 'guest') {
    for (const b of state.buildings) {
      if (b.dropT !== undefined && b.dropT < b.dropDur) {
        b.dropT = Math.min(b.dropDur, b.dropT + rawDt);
        if (b.dropT >= b.dropDur && !b.landed) { b.landed = true; spawnDust(state, b.x, b.y, false); sfxAt(state, 'place', b.x, b.y, false); }
      }
    }
    for (const u of state.units) {
      if (u.dropT !== undefined && u.dropT < u.dropDur) {
        u.dropT = Math.min(u.dropDur, u.dropT + rawDt);
        if (u.dropT >= u.dropDur && !u.landed) { u.landed = true; spawnDust(state, u.x, u.y, false, 2, 4); sfxAt(state, 'place', u.x, u.y, false); }
      }
      if (!(u.slowTimer > 0)) u.walkPhase += rawDt * (u.inWater ? 6 : 11);
      if (u.tx !== undefined) { u.x += (u.tx - u.x) * 0.25; u.y += (u.ty - u.y) * 0.25; }
    }
    for (let i = state.effects.length - 1; i >= 0; i--) if ((state.effects[i].t += rawDt) >= state.effects[i].dur) state.effects.splice(i, 1);
    return;
  }

  const dt = rawDt * speedMult;
  state.time += dt;
  if ((state.flow.timer -= dt) <= 0) { state.flow.timer = 2.6; recomputeFlow(state); }

  const tc = { 1:0, 2:0 };
  const bns = {
    1:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0 },
    2:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0 }
  };
  for (const mt of state.mapTowers) {
    mt.p1 = false; mt.p2 = false;
    for (const b of state.buildings) if (rectsNear(mt, b, mt.rad)) { if (b.owner === 1) mt.p1 = true; else mt.p2 = true; }
    for (const ow of [1, 2]) if ((ow === 1 && mt.p1) || (ow === 2 && mt.p2)) {
      tc[ow]++; const o = bns[ow];
      if (mt.bonus === 'dmg') o.dmg += 0.15; else if (mt.bonus === 'gold') o.gold += 0.20;
      else if (mt.bonus === 'siege') o.siege += 0.25; else if (mt.bonus === 'speed') { o.spawn += 0.20; o.move += 0.15; }
      else if (mt.bonus === 'armor') { o.armor += 2; o.hpMult += 0.15; } else if (mt.bonus === 'atkspd') { o.atkSpd += 0.15; o.range += 0.15; }
      else if (mt.bonus === 'regen') o.regen += 3; else if (mt.bonus === 'draw') o.drawSpd += 0.10;
      else if (mt.bonus === 'overheal') o.overheal += 15; else if (mt.bonus === 'bounty') o.bounty += 0.50;
      else if (mt.bonus === 'thorns') o.thorns += 0.20; else if (mt.bonus === 'valor') { o.dmg += 0.12; o.move += 0.10; }
    }
  }
  state.towerBonus = tc; state.bonuses = bns;

  if ((state.chestTimer -= dt) <= 0) {
    state.chestTimer = 60;
    if (state.chests.length < 2) {
      for (let i = 0; i < 60; i++) {
        const gx = Math.floor(10 + Math.random() * (state.cols - 20)), gy = Math.floor(10 + Math.random() * (state.rows - 20));
        if (state.land[gy]?.[gx] && !state.rocks[gy][gx] && !state.water[gy][gx] && !getBldgAt(state, gx, gy) && !getTowerAt(state, gx, gy)) {
          const cx = (gx + 0.5) * TILE, cy = (gy + 0.5) * TILE;
          state.chests.push({ id: state.nextId++, x: cx, y: cy });
          addRing(state, cx, cy, 2.2, '#f5c451'); break;
        }
      }
    }
  }
  if ((state.wildTimer -= dt) <= 0) {
    state.wildTimer = 35;
    let wildCount = 0; for (const u of state.units) if (u.owner === 3) wildCount++;
    const wildKinds = ['deer','deer','bear','dryad'].filter(k => data.UNITS[k]);
    if (wildCount < 16 && wildKinds.length) spawnWildlife(data, state, wildKinds[Math.floor(Math.random() * wildKinds.length)]);
  }

  buildSpatialGrid(state);
  const tauntBldgs = [];
  for (const b of state.buildings) {
    const sd = getStructDef(data, b.cardId), tr = sd?.tauntRadius || (b.cardId === 'wall' ? 135 : 0);
    if (tr > 0) tauntBldgs.push({ b, tr });
  }

  const prof = AI_PROFILES[state.diff], inc = { 1:0.6, 2: state.pvpMode ? 0.6 : prof.baseInc };
  const whInc = { 1:0, 2:0 }, stInc = { 1:0, 2:0 }, drawMult = { 1:1, 2:1 };
  for (const b of state.buildings) {
    if (b.dropT !== undefined && b.dropT < b.dropDur) {
      b.dropT = Math.min(b.dropDur, b.dropT + dt);
      if (b.dropT >= b.dropDur && !b.landed) { b.landed = true; spawnDust(state, b.x, b.y); sfxAt(state, 'place', b.x, b.y); }
    }
    if (bns[b.owner].regen > 0 && b.hp < b.maxHp) b.hp = Math.min(b.maxHp, b.hp + bns[b.owner].regen * dt);
    const c = getStructDef(data, b.cardId); if (!c) continue;
    if (c.drawSpd) bns[b.owner].drawSpd += c.drawSpd;
    if (c.opDrawSlow) drawMult[b.owner === 1 ? 2 : 1] *= Math.max(0.1, 1 - c.opDrawSlow);
    if (c.bType === 'econ') {
      const wm = adjBldgs(state, b, o => (getStructDef(data, o.cardId)?.adjGold || 0) > 0);
      const m = 1 + wm.reduce((s, w) => s + getStructDef(data, w.cardId).adjGold, 0);
      const veinMult = ((c.veinHalf || b.cardId === 'mine') && !mineOnVein(state, b)) ? 0.5 : 1.0;
      const aiMult = !state.pvpMode && b.owner === 2 ? prof.econMult : 1;
      inc[b.owner] += (c.income || 0) * veinMult * m * aiMult;
      whInc[b.owner] += (c.wheatIncome || 0) * m * aiMult;
      stInc[b.owner] += (c.stoneIncome || 0) * m * aiMult;
    }
    if (c.bType === 'barracks' && c.unit && data.UNITS[c.unit]) {
      const cl = adjBldgs(state, b, o => (getStructDef(data, o.cardId)?.adjSpawn || 0) > 0), iv = c.interval || 9.0;
      b.timer += dt * (1 + cl.reduce((s, x) => s + getStructDef(data, x.cardId).adjSpawn, 0)) * bns[b.owner].spawn;
      if (b.timer >= iv) {
        b.timer -= iv;
        const fg = adjBldgs(state, b, o => { const sd = getStructDef(data, o.cardId); return (sd?.adjDmg || 0) > 0 || (sd?.adjArmor || 0) > 0; });
        const dmgM = 1 + fg.reduce((s, f) => s + (getStructDef(data, f.cardId).adjDmg || 0), 0);
        const armB = fg.reduce((s, f) => s + (getStructDef(data, f.cardId).adjArmor || 0), 0);
        const sx = b.x + (b.owner === 1 ? (b.w * TILE / 2 + 12) : -(b.w * TILE / 2 + 12));
        for (let i = 0; i < (c.count || 1); i++) spawnUnit(data, state, b.owner, c.unit, sx, b.y, { dmgMult:dmgM, armor:armB }, null, false);

        let boosted = false;
        if (state.wheat[b.owner] >= 6) {
          state.wheat[b.owner] -= 6;
          b.timer = Math.min(iv * 0.9, b.timer + iv * 0.35);
          addRing(state, b.x, b.y, Math.max(b.w, b.h) * 0.75, '#fde047');
          boosted = true;
        }
        if ((b.cardId === 'airship_yard' || c.unit === 'airship') && state.lumber[b.owner] >= 6) {
          state.lumber[b.owner] -= 6;
          b.timer = Math.min(iv * 0.9, b.timer + iv * 0.35);
          addRing(state, b.x, b.y, Math.max(b.w, b.h) * 0.88, '#a3e635');
          boosted = true;
        }
        if (!boosted) addRing(state, b.x, b.y, Math.max(b.w, b.h) * 0.6, b.owner === 1 ? '#5eead4' : '#fb7185');
        sfxAt(state, 'spawn', b.x, b.y);
      }
    }
    if (c.spawnCard && c.cardInterval > 0) {
      b.cardTimer = (b.cardTimer || 0) + dt;
      if (b.cardTimer >= c.cardInterval) {
        b.cardTimer -= c.cardInterval;
        const cnt = c.cardCount || 1;
        let spawnedName = '';
        for (let i = 0; i < cnt; i++) {
          const cid = resolveSpawnCard(data, c.spawnCard);
          if (!cid) continue;
          giveCardToHand(data, state, ui, b.owner, cid);
          spawnedName = data.CARDS[cid]?.name || cid;
          if (b.owner === state.myId) { ui.onDrawAnim?.(cid); ui.onSfxUI?.('draw'); }
          else if (state.pvpMode === 'host' && b.owner === 2) state.netEvents.push({ t:'draw', id:cid });
        }
        if (spawnedName) {
          addRing(state, b.x, b.y, Math.max(b.w, b.h) * 0.7, '#67e8f9');
          addText(state, b.x, b.y, cnt > 1 ? `+${cnt} ${spawnedName}` : `+${spawnedName}`, '#67e8f9');
          sfxAt(state, 'spawn', b.x, b.y);
        }
      }
    }
    if (c.range && (b.atkCd -= dt * bns[b.owner].atkSpd) <= 0) {
      const fg = adjBldgs(state, b, o => (getStructDef(data, o.cardId)?.adjDmg || 0) > 0);
      const dmg = (c.dmg || 15) * (1 + fg.reduce((s, f) => s + (getStructDef(data, f.cardId).adjDmg || 0), 0));
      const best = findNearestEnemyUnit(state, b.x, b.y, c.range * bns[b.owner].range, b.owner, true);
      if (best) {
        b.atkCd = c.cd || 1.0; sfxAt(state, 'bow', b.x, b.y);
        const pSz = c.projSize || (c.splash ? 7 : 5), pCol = c.projColor || (c.splash ? '#fb923c' : (b.owner === 1 ? '#67e8f9' : '#fda4af')), pSpd = c.projSpd || 390;
        state.projectiles.push({
          owner:b.owner, x:b.x, y:b.y, target:best, tx:best.x, ty:best.y, isB:false, isProp:false, spd:pSpd, dmg, cls:'ranged', ap:true,
          splash:c.splash || 0, color:pCol, pw:pSz, ph:c.splash ? pSz : Math.max(2, Math.round(pSz * 0.6)),
          burnDps: c.burnDps || 0, burnDur: c.burnDur || 0, chain: c.chain || 0, chainRange: c.chainRange || 130, chainMult: c.chainMult || 0.75
        });
      }
    }
    if ((c.healPerSec || 0) > 0 && (b.timer += dt) >= 1) {
      b.timer -= 1;
      const h = c.healPerSec, rad = c.healRadius || 120, sh = state.sh; let ok = false;
      const cx0 = Math.max(0, ((b.x - rad) / SH_CELL) | 0), cx1 = Math.min(sh.cols - 1, ((b.x + rad) / SH_CELL) | 0);
      const cy0 = Math.max(0, ((b.y - rad) / SH_CELL) | 0), cy1 = Math.min(sh.rows - 1, ((b.y + rad) / SH_CELL) | 0);
      for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
        for (const ui of sh.buckets[cy * sh.cols + cx]) {
          const u = state.units[ui];
          if (u.owner === b.owner && u.hp < u.maxHp && Math.hypot(u.x - b.x, u.y - b.y) <= rad) { u.hp = Math.min(u.maxHp, u.hp + h); ok = true; }
        }
      }
      if (ok) { addRing(state, b.x, b.y, rad / TILE, 'rgba(74,222,128,0.45)'); sfxAt(state, 'heal', b.x, b.y); }
    }
  }

  state.drawMult = drawMult;
  for (const ow of (state.pvpMode ? [1, 2] : [1])) {
    const ps = state.p[ow], effDraw = Math.max(0.25, bns[ow].drawSpd * drawMult[ow]);
    if (ps.hand.length < SOFT_HAND) {
      if ((ps.drawTimer += dt * effDraw) >= DRAW_INT) { ps.drawTimer -= DRAW_INT; drawCardToHand(data, state, ui, ow, true); }
    } else ps.drawTimer = 0;
  }

  inc[1] *= bns[1].gold; inc[2] *= bns[2].gold;
  state.income = inc; state.gold[1] += inc[1] * dt; state.gold[2] += inc[2] * dt;
  state.wheatInc = whInc; state.wheat[1] += whInc[1] * dt; state.wheat[2] += whInc[2] * dt;
  state.stoneInc = stInc; state.stone[1] += stInc[1] * dt; state.stone[2] += stInc[2] * dt;

  if ((state.stoneTick += dt) >= 0.5) {
    state.stoneTick -= 0.5;
    for (const ow of [1, 2]) if (state.stone[ow] >= 2) {
      let tgtB = null, lowPct = 1;
      for (const b of state.buildings) if (b.owner === ow && b.hp < b.maxHp) { const pct = b.hp / b.maxHp; if (pct < lowPct) { lowPct = pct; tgtB = b; } }
      if (tgtB) { state.stone[ow] -= 2; tgtB.hp = Math.min(tgtB.maxHp, tgtB.hp + 18); addRing(state, tgtB.x, tgtB.y, Math.max(tgtB.w, tgtB.h) * 0.5, '#cbd5e1'); }
    }
  }

  const uById = new Map(state.units.map(u => [u.id, u]));
  const bById = new Map(state.buildings.map(b => [b.id, b]));
  const propById = new Map(state.props.map(p => [p.id, p]));

  for (const u of state.units) {
    const def = data.UNITS[u.unitId]; if (!def) continue;
    if (u.dropT !== undefined && u.dropT < u.dropDur) {
      u.dropT = Math.min(u.dropDur, u.dropT + dt);
      if (u.dropT >= u.dropDur && !u.landed) { u.landed = true; spawnDust(state, u.x, u.y, true, 2, 4); sfxAt(state, 'place', u.x, u.y); }
      u._px = u.x; u._py = u.y;
      continue;
    }

    const prevX = u.x, prevY = u.y;
    const myBns = bns[u.owner] || { move:1, atkSpd:1, range:1, regen:0 };
    if (myBns.regen > 0 && u.hp < u.maxHp) u.hp = Math.min(u.maxHp, u.hp + myBns.regen * dt);
    if (u.bannerTimer > 0) u.bannerTimer -= dt;
    const frozen = u.slowTimer > 0;
    if (frozen) { u.slowTimer -= dt; if (u.slowTimer < 0) u.slowTimer = 0; }

    if (u.charmTimer > 0) {
      u.charmTimer -= dt;
      if (u.charmTimer <= 0) {
        u.charmTimer = 0;
        if (u.charmOrigOwner) {
          u.owner = u.charmOrigOwner; u.charmOrigOwner = 0;
          u.order = null; u.aggroId = null; u.stallT = 0; u.facing = u.owner === 1 ? 1 : -1;
          state.selectedUnits.delete(u.id); addRing(state, u.x, u.y, 1.0, '#c084fc');
        }
      }
    }

    const ugx = Math.floor(u.x / TILE), ugy = Math.floor(u.y / TILE);
    u.inWater = !def.flying && isWater(state, ugx, ugy);
    u.onRoad = !def.flying && !u.inWater && isRoad(state, ugx, ugy);

    if (u.burnTimer > 0) {
      if (u.inWater) { u.burnTimer = 0; u.burnDps = 0; u.burnTick = 0; addRing(state, u.x, u.y, 1.0, '#67e8f9'); }
      else {
        u.burnTimer -= dt; u.burnTick = (u.burnTick || 0) + dt;
        if (u.burnTick >= 0.5) {
          u.burnTick -= 0.5; const bDmg = u.burnDps * 0.5; dealRaw(u, bDmg); addDmgNum(state, u, bDmg, false);
          if (u.owner === 3 && (u.burnOwner === 1 || u.burnOwner === 2)) u.lastHitOwner = u.burnOwner;
        }
        if (u.burnTimer <= 0) { u.burnTimer = 0; u.burnDps = 0; u.burnTick = 0; }
      }
    }

    if (frozen) { u._px = u.x; u._py = u.y; continue; }

    const haste = u.bannerTimer > 0 ? 1.5 : 1.0;
    const moveSpd = def.spd * haste * myBns.move * (u.inWater ? 0.5 : (u.onRoad ? 1.12 : 1.0));
    u.atkCd -= dt * haste * myBns.atkSpd;

    if (u.owner === 1 || u.owner === 2) {
      for (let ci = state.chests.length - 1; ci >= 0; ci--) {
        const ch = state.chests[ci];
        if (Math.hypot(u.x - ch.x, u.y - ch.y) <= 28) {
          state.chests.splice(ci, 1); addRing(state, ch.x, ch.y, 2.2, '#f5c451');
          let cPool = state.time < 60 ? data.CHEST_POOL.filter(id => data.CARDS[id] && data.CARDS[id].kind !== 'unit') : data.CHEST_POOL.filter(id => !!data.CARDS[id]);
          if (!cPool.length) cPool = data.CHEST_POOL.filter(id => !!data.CARDS[id]);
          if (!cPool.length) { state.gold[u.owner] += 45; addText(state, ch.x, ch.y, '+45g!', '#f5c451'); }
          else {
            const choices = shuffle(cPool).slice(0, Math.min(3, cPool.length));
            if (u.owner === 1) ui.onChestOpen?.(choices);
            else if (state.pvpMode === 'host') { state.p[2].pendingChest = choices; state.netEvents.push({ t:'chest', choices }); }
            else giveCardToHand(data, state, ui, 2, choices[0]);
          }
        }
      }
    }

    if (u.owner === 3) {
      if (u.unitId === 'deer') {
        if (u.fleeTimer > 0) u.fleeTimer -= dt;
        const scare = findNearestEnemyUnit(state, u.x, u.y, 85, 3, true);
        if (scare || u.fleeTimer > 0) {
          const src = scare || { x:u.homeX, y:u.homeY };
          const dx = u.x - src.x, dy = u.y - src.y, d = Math.hypot(dx, dy) || 1;
          u.x += (dx / d) * moveSpd * dt; u.y += (dy / d) * moveSpd * dt; u.facing = dx >= 0 ? 1 : -1; u.walkPhase += dt * 12;
        } else {
          if ((u.wanderTimer -= dt) <= 0) { u.wanderTimer = 2 + Math.random() * 3; u.wanderX = u.homeX + (Math.random() - 0.5) * 140; u.wanderY = u.homeY + (Math.random() - 0.5) * 140; }
          const dx = u.wanderX - u.x, dy = u.wanderY - u.y, d = Math.hypot(dx, dy);
          if (d > 8) { u.x += (dx / d) * moveSpd * 0.4 * dt; u.y += (dy / d) * moveSpd * 0.4 * dt; u.facing = (dx - dy) >= 0 ? 1 : -1; u.walkPhase += dt * 6; }
        }
        clampGroundUnit(state, u, def, prevX, prevY); u._px = u.x; u._py = u.y;
        continue;
      }
      let wTgt = null;
      if (u.unitId === 'bear') {
        const cand = findNearestEnemyUnit(state, u.x, u.y, 155, 3, true);
        if (cand && Math.hypot(cand.x - u.homeX, cand.y - u.homeY) <= 260) wTgt = cand;
        else if (u.aggroId) { const ag = uById.get(u.aggroId); if (ag && Math.hypot(ag.x - u.homeX, ag.y - u.homeY) <= 260) wTgt = ag; else u.aggroId = null; }
      } else {
        wTgt = u.aggroId ? uById.get(u.aggroId) : null;
        if (wTgt && Math.hypot(wTgt.x - u.homeX, wTgt.y - u.homeY) > 220) { wTgt = null; u.aggroId = null; }
      }
      if (wTgt) {
        const dx = wTgt.x - u.x, dy = wTgt.y - u.y, dist = Math.hypot(dx, dy);
        if (Math.abs(dx - dy) > 1) u.facing = (dx - dy) >= 0 ? 1 : -1;
        if (dist <= def.range + (data.UNITS[wTgt.unitId]?.r || 9)) {
          if (u.atkCd <= 0) {
            u.atkCd = def.cd;
            if (def.range > 40) {
              sfxAt(state, 'bow', u.x, u.y);
              const pSz = def.projSize || (def.splash ? 7 : 5), pCol = def.projColor || (def.splash ? '#fb923c' : '#4ade80'), pSpd = def.projSpd || 320;
              state.projectiles.push({ owner:3, x:u.x, y:u.y, target:wTgt, tx:wTgt.x, ty:wTgt.y, isB:false, isProp:false, spd:pSpd, dmg:u.dmg, cls:def.cls, ap:def.ap, splash:def.splash || 0, color:pCol, pw:pSz, ph:def.splash ? pSz : Math.max(2, Math.round(pSz * 0.6)), burnDps: def.burnDps || 0, burnDur: def.burnDur || 0 });
            } else applyDmg(data, state, wTgt, u.dmg, def.cls, def.ap, false, 3, true, u);
          }
        } else { u.x += (dx / dist) * moveSpd * dt; u.y += (dy / dist) * moveSpd * dt; u.walkPhase += dt * 10; }
      } else {
        if ((u.wanderTimer -= dt) <= 0) { u.wanderTimer = 2.5 + Math.random() * 3; u.wanderX = u.homeX + (Math.random() - 0.5) * 110; u.wanderY = u.homeY + (Math.random() - 0.5) * 110; }
        const dx = u.wanderX - u.x, dy = u.wanderY - u.y, d = Math.hypot(dx, dy);
        if (d > 8) { u.x += (dx / d) * moveSpd * 0.45 * dt; u.y += (dy / d) * moveSpd * 0.45 * dt; u.facing = (dx - dy) >= 0 ? 1 : -1; u.walkPhase += dt * 6; }
      }
      clampGroundUnit(state, u, def, prevX, prevY); u._px = u.x; u._py = u.y;
      continue;
    }

    let bsBusy = false;
    if (u.unitId === 'blacksmith') {
      const anchorB = u.order?.type === 'patrol' ? bById.get(u.order.bldgId) : null;
      const centerX = anchorB ? anchorB.x : u.x, centerY = anchorB ? anchorB.y : u.y;
      if ((u.workCd -= dt) <= 0) {
        const need = state.buildings.find(b => b.owner === u.owner && Math.hypot(b.x - centerX, b.y - centerY) <= 155 && (b.hp < b.maxHp || b.oh < 50));
        if (need) {
          const dist = Math.hypot(need.x - u.x, need.y - u.y);
          if (dist <= Math.max(need.w, need.h) * TILE * 0.5 + 32) {
            u.workCd = 0.85;
            if (need.hp < need.maxHp) need.hp = Math.min(need.maxHp, need.hp + 16);
            if (need.oh < 50) need.oh = Math.min(50, (need.oh || 0) + 15);
            addRing(state, need.x, need.y, Math.max(need.w, need.h) * 0.55, '#f5c451'); sfxAt(state, 'place', need.x, need.y);
          } else {
            const dx = need.x - u.x, dy = need.y - u.y;
            u.x += (dx / dist) * moveSpd * dt; u.y += (dy / dist) * moveSpd * dt; u.facing = (dx - dy) >= 0 ? 1 : -1; u.walkPhase += dt * 9; bsBusy = true;
          }
        }
      }
    }

    const isIdleWorker = u.unitId === 'farmer' || u.unitId === 'miner' || u.unitId === 'blacksmith';
    if (!bsBusy) {
      let tgt = null, isB = false, isProp = false, patrolGoal = null, movedByOrder = false;
      if (u.order && u.order.type === 'move') {
        const dx = u.order.x - u.x, dy = u.order.y - u.y, d = Math.hypot(dx, dy);
        if (d < 12) { u.order = null; u.stallT = 0; u.wanderX = u.x; u.wanderY = u.y; }
        else {
          u.x += (dx / d) * moveSpd * dt; u.y += (dy / d) * moveSpd * dt;
          if (Math.abs(dx - dy) > 1) u.facing = (dx - dy) >= 0 ? 1 : -1;
          u.walkPhase += dt * (u.inWater ? 6 : 11);
          clampGroundUnit(state, u, def, prevX, prevY);
          if (!def.flying && Math.hypot(u.x - prevX, u.y - prevY) < moveSpd * dt * 0.15) {
            u.stallT = (u.stallT || 0) + dt; if (u.stallT > 0.35) { u.order = null; u.stallT = 0; }
          } else u.stallT = 0;
          movedByOrder = true;
        }
      } else if (u.order && u.order.type === 'attack') {
        const f = uById.get(u.order.id) || bById.get(u.order.id);
        if (!f) u.order = null; else { tgt = f; isB = !!f.cardId; }
      } else if (u.order && u.order.type === 'attackProp') {
        const pr = propById.get(u.order.id);
        if (!pr || pr.hp <= 0) u.order = null; else { tgt = pr; isProp = true; }
      } else if (u.order && u.order.type === 'patrol') {
        const pb = bById.get(u.order.bldgId);
        if (!pb) u.order = null;
        else {
          const pRad = (Math.max(pb.w, pb.h) * 0.5 + 2.4) * TILE;
          if (u.unitId !== 'blacksmith') {
            const cand = findNearestEnemyUnit(state, pb.x, pb.y, 260, u.owner, true);
            if (cand) { tgt = cand; isB = false; }
          }
          if (!tgt) {
            const gx = pb.x + Math.cos(u.order.angle) * pRad, gy = pb.y + Math.sin(u.order.angle) * pRad;
            if (!def.flying && !canStepHeight(state, ugx, ugy, Math.floor(gx / TILE), Math.floor(gy / TILE))) u.order.angle += dt * 3.5;
            else if (Math.hypot(gx - u.x, gy - u.y) < 42) u.order.angle += dt * (moveSpd / pRad);
            patrolGoal = { x: Math.max(TILE * 2, Math.min(state.ww - TILE * 2, pb.x + Math.cos(u.order.angle) * pRad)), y: Math.max(TILE * 2, Math.min(state.wh - TILE * 2, pb.y + Math.sin(u.order.angle) * pRad)) };
          }
        }
      }

      const isFieldWorker = u.unitId === 'farmer' || u.unitId === 'miner';
      if (!movedByOrder && !tgt && !patrolGoal && u.unitId !== 'blacksmith') {
        const scanR = isFieldWorker ? 95 : (state.peaceful[u.owner] ? 150 : 240);
        if (!isFieldWorker && tauntBldgs.length) {
          let wallBest = Infinity;
          for (const tb of tauntBldgs) if (tb.b.owner !== u.owner) {
            const d = Math.hypot(tb.b.x - u.x, tb.b.y - u.y);
            if (d <= tb.tr && d < wallBest) { wallBest = d; tgt = tb.b; isB = true; }
          }
        }
        if (!tgt) { tgt = findNearestEnemyUnit(state, u.x, u.y, scanR, u.owner, true); if (tgt) isB = false; }
        if (!tgt && !isFieldWorker && !state.peaceful[u.owner]) {
          let bb = 195;
          for (const b of state.buildings) if (b.owner !== u.owner) { const d = Math.hypot(b.x - u.x, b.y - u.y); if (d < bb) { bb = d; tgt = b; isB = true; } }
        }
      }

      if (!movedByOrder) {
        if (tgt) {
          const dx = tgt.x - u.x, dy = tgt.y - u.y, dist = Math.hypot(dx, dy);
          if (Math.abs(dx - dy) > 1) u.facing = (dx - dy) >= 0 ? 1 : -1;
          const pad = isProp ? (TILE * 1.25) : (isB ? (Math.max(tgt.w, tgt.h) * TILE * 0.45) : (data.UNITS[tgt.unitId]?.r || 9));
          const effRng = def.range * (def.range > 40 ? myBns.range : 1);
          if (dist <= effRng + pad) {
            if (u.atkCd <= 0) {
              u.atkCd = def.cd; const dmg = u.dmg * (u.bannerTimer > 0 ? 1.45 : 1.0);
              if (def.range > 40) {
                sfxAt(state, def.splash ? 'boom' : 'bow', u.x, u.y);
                const pSz = def.projSize || (def.splash ? 7 : 5), pCol = def.projColor || (u.unitId === 'wyvern' ? '#fb923c' : (u.unitId === 'airship' ? '#f5c451' : (def.splash ? '#fb923c' : (u.owner === 1 ? '#67e8f9' : '#fda4af')))), pSpd = def.projSpd || (def.splash ? 245 : 350);
                state.projectiles.push({ owner:u.owner, x:u.x, y:u.y, target:tgt, tx:tgt.x, ty:tgt.y, isB, isProp, spd:pSpd, dmg, cls:def.cls, ap:def.ap, splash: isProp ? 0 : def.splash, color:pCol, pw:pSz, ph:def.splash ? pSz : Math.max(2, Math.round(pSz * 0.6)), attUnit:u, burnDps: def.burnDps || 0, burnDur: def.burnDur || 0, chain: isProp ? 0 : (def.chain || 0), chainRange: def.chainRange || 130, chainMult: def.chainMult || 0.75 });
              } else if (isProp) {
                applyPropDmg(state, tgt, dmg, def.cls, def.ap, u.owner);
              } else if (def.splash > 0) {
                addRing(state, tgt.x, tgt.y, def.splash / TILE, '#fb923c', true, '#fb923c', 0.28); sfxAt(state, 'boom', tgt.x, tgt.y);
                for (const e of state.units) if (e.owner !== u.owner && e.owner !== 3 && Math.hypot(e.x - tgt.x, e.y - tgt.y) <= def.splash) applyDmg(data, state, e, dmg, def.cls, def.ap, false, u.owner, false, u);
                for (const b of state.buildings) if (b.owner !== u.owner && Math.hypot(b.x - tgt.x, b.y - tgt.y) <= def.splash) applyDmg(data, state, b, dmg, def.cls, def.ap, true, u.owner, false, u);
              } else {
                applyDmg(data, state, tgt, dmg, def.cls, def.ap, isB, u.owner, true, u);
                if (def.chain > 0) triggerChainLightning(data, state, tgt, isB, dmg, u.owner, def.chain, def.chainRange || 130, def.chainMult || 0.75);
              }
            }
          } else { u.x += (dx / dist) * moveSpd * dt; u.y += (dy / dist) * moveSpd * dt; u.walkPhase += dt * (u.inWater ? 6 : 11); }
        } else if (patrolGoal) {
          const dx = patrolGoal.x - u.x, dy = patrolGoal.y - u.y, d = Math.hypot(dx, dy);
          if (d > 4) { u.x += (dx / d) * moveSpd * dt; u.y += (dy / d) * moveSpd * dt; if (Math.abs(dx - dy) > 0.5) u.facing = (dx - dy) >= 0 ? 1 : -1; u.walkPhase += dt * (u.inWater ? 6 : 11); }
        } else if (isIdleWorker || state.peaceful[u.owner]) {
          const ax = isIdleWorker ? u.homeX : u.wanderX, ay = isIdleWorker ? u.homeY : u.wanderY;
          if ((u.wanderTimer -= dt) <= 0) { u.wanderTimer = 2 + Math.random() * 3; const rSpan = isFieldWorker ? 95 : 70; u.wanderX = ax + (Math.random() - 0.5) * rSpan; u.wanderY = ay + (Math.random() - 0.5) * rSpan; }
          const dx = u.wanderX - u.x, dy = u.wanderY - u.y, d = Math.hypot(dx, dy);
          if (d > 8) { u.x += (dx / d) * moveSpd * 0.55 * dt; u.y += (dy / d) * moveSpd * 0.55 * dt; if (Math.abs(dx - dy) > 0.5) u.facing = (dx - dy) >= 0 ? 1 : -1; u.walkPhase += dt * 6; }
        } else if (def.flying) {
          let bestB = null, bestBD = Infinity;
          for (const b of state.buildings) if (b.owner !== u.owner) { const d = Math.hypot(b.x - u.x, b.y - u.y); if (d < bestBD) { bestBD = d; bestB = b; } }
          if (bestB) { const dx = bestB.x - u.x, dy = bestB.y - u.y, d = Math.hypot(dx, dy); if (d > 1) { u.x += (dx / d) * moveSpd * dt; u.y += (dy / d) * moveSpd * dt; if (Math.abs(dx - dy) > 0.5) u.facing = (dx - dy) >= 0 ? 1 : -1; u.walkPhase += dt * 11; } }
        } else {
          const fg = state.flow[u.owner], gx = Math.max(0, Math.min(state.cols - 1, ugx)), gy = Math.max(0, Math.min(state.rows - 1, ugy)), h0 = getHeight(state, gx, gy);
          const curD = fg ? fg[gy * state.cols + gx] : -1;
          if (curD > 0) {
            let bestD = curD, bx = gx, by = gy;
            for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]) {
              const nx = gx + dx, ny = gy + dy;
              if (nx >= 0 && nx < state.cols && ny >= 0 && ny < state.rows && state.land[ny][nx] && !state.rocks[ny][nx] && Math.abs(state.heights[ny][nx] - h0) <= 1) {
                const nd = fg[ny * state.cols + nx];
                if (nd >= 0 && nd < bestD && !(dx && dy && (!canStepHeight(state, gx, gy, nx, gy) || !canStepHeight(state, gx, gy, gx, ny)))) { bestD = nd; bx = nx; by = ny; }
              }
            }
            const tx = (bx + 0.5) * TILE, ty = (by + 0.5) * TILE, dx = tx - u.x, dy = ty - u.y, d = Math.hypot(dx, dy);
            if (d > 1) { u.x += (dx / d) * moveSpd * dt; u.y += (dy / d) * moveSpd * dt; if (Math.abs(dx - dy) > 0.5) u.facing = (dx - dy) >= 0 ? 1 : -1; u.walkPhase += dt * (u.inWater ? 6 : 11); }
            u.wanderX = u.x; u.wanderY = u.y;
          }
        }
      }
    }

    clampGroundUnit(state, u, def, prevX, prevY);
    u._px = u.x; u._py = u.y;
  }

  buildSpatialGrid(state);
  const sh = state.sh;
  for (let i = 0; i < state.units.length; i++) {
    const a = state.units[i], defA = data.UNITS[a.unitId] || { r:9 };
    const cx0 = Math.max(0, ((a.x - 44) / SH_CELL) | 0), cx1 = Math.min(sh.cols - 1, ((a.x + 44) / SH_CELL) | 0);
    const cy0 = Math.max(0, ((a.y - 44) / SH_CELL) | 0), cy1 = Math.min(sh.rows - 1, ((a.y + 44) / SH_CELL) | 0);
    for (let cy = cy0; cy <= cy1; cy++) {
      const rowOff = cy * sh.cols;
      for (let cx = cx0; cx <= cx1; cx++) {
        const bkt = sh.buckets[rowOff + cx];
        for (let k = 0; k < bkt.length; k++) {
          const j = bkt[k]; if (j <= i) continue;
          const b = state.units[j], defB = data.UNITS[b.unitId] || { r:9 };
          if (!!defA.flying !== !!defB.flying) continue;
          const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy, m = defA.r + defB.r + 1;
          if (d2 > 0 && d2 < m * m) { const d = Math.sqrt(d2), p = (m - d) * 0.35, nx = dx / d, ny = dy / d; a.x -= nx * p; a.y -= ny * p; b.x += nx * p; b.y += ny * p; }
        }
      }
    }
    clampGroundUnit(state, a, defA, a._px ?? a.x, a._py ?? a.y);
    a.x = Math.max(TILE, Math.min(state.ww - TILE, a.x)); a.y = Math.max(TILE, Math.min(state.wh - TILE, a.y));
  }

  for (let i = state.projectiles.length - 1; i >= 0; i--) {
    const p = state.projectiles[i];
    if (p.target && p.target.hp > 0) { p.tx = p.target.x; p.ty = p.target.y; }
    const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy);
    if (d <= p.spd * dt + 4) {
      if (p.splash > 0) {
        addRing(state, p.tx, p.ty, p.splash / TILE, '#fb923c', true, '#fb923c', 0.28); sfxAt(state, 'boom', p.tx, p.ty);
        for (const e of state.units) if (e.owner !== 3 && e.owner !== p.owner && Math.hypot(e.x - p.tx, e.y - p.ty) <= p.splash) applyDmg(data, state, e, p.dmg, p.cls, p.ap, false, p.owner, false, p.attUnit, p.burnDps || 0, p.burnDur || 0);
        for (const b of state.buildings) if (b.owner !== p.owner && Math.hypot(b.x - p.tx, b.y - p.ty) <= p.splash) applyDmg(data, state, b, p.dmg, p.cls, p.ap, true, p.owner, false, p.attUnit);
      } else if (p.isProp) {
        if (p.target && p.target.hp > 0) applyPropDmg(state, p.target, p.dmg, p.cls, p.ap, p.owner);
      } else if (p.target && p.target.hp > 0 && p.target.owner !== p.owner) {
        applyDmg(data, state, p.target, p.dmg, p.cls, p.ap, p.isB, p.owner, true, p.attUnit, p.burnDps || 0, p.burnDur || 0);
        if (p.chain > 0) triggerChainLightning(data, state, p.target, p.isB, p.dmg, p.owner, p.chain, p.chainRange || 130, p.chainMult || 0.75);
      }
      state.projectiles.splice(i, 1);
    } else { p.x += (dx / d) * p.spd * dt; p.y += (dy / d) * p.spd * dt; }
  }

  let deathPasses = 0;
  while (deathPasses++ < 6) {
    const dead = [];
    for (let i = state.units.length - 1; i >= 0; i--) {
      if (state.units[i].hp <= 0) { const u = state.units.splice(i, 1)[0]; state.selectedUnits.delete(u.id); dead.push(u); }
    }
    if (!dead.length) break;
    for (const u of dead) {
      const def = data.UNITS[u.unitId];
      if (u.owner === 3) {
        const killer = u.lastHitOwner || (u.aggroId ? (uById.get(u.aggroId)?.owner || 1) : 1);
        if (killer === 1 || killer === 2) state.gold[killer] += (u.unitId === 'deer' ? 12 : 25) * (bns[killer]?.bounty || 1);
        if (def?.onDeath === 'heal_killer' && (killer === 1 || killer === 2)) {
          const rad = def.onDeathRad || 130, hv = def.onDeathVal || 40;
          for (const f of state.units) if (f.owner === killer && Math.hypot(f.x - u.x, f.y - u.y) <= rad) f.hp = Math.min(f.maxHp, f.hp + hv);
          addRing(state, u.x, u.y, rad / TILE, '#4ade80');
        }
      } else { const k = u.owner === 1 ? 2 : 1; state.gold[k] += (def?.titan ? 3.5 : 0.4) * (bns[k]?.bounty || 1); }
      const od = def?.onDeath || '';
      if (od === 'explode') {
        const rad = def.onDeathRad || 85, dmg = def.onDeathVal || 75;
        addRing(state, u.x, u.y, rad / TILE, '#fb923c', true, '#fb923c', 0.30); sfxAt(state, 'boom', u.x, u.y);
        for (const e of state.units) if (e.owner !== u.owner && Math.hypot(e.x - u.x, e.y - u.y) <= rad) applyDmg(data, state, e, dmg, 'siege', true, false, u.owner, false, null, def.burnDps || 0, def.burnDur || 0);
        for (const b of state.buildings) if (b.owner !== u.owner && Math.hypot(b.x - u.x, b.y - u.y) <= rad) applyDmg(data, state, b, dmg, 'siege', true, true, u.owner, false);
      } else if (od === 'heal_allies') {
        const rad = def.onDeathRad || 120, hv = def.onDeathVal || 40;
        addRing(state, u.x, u.y, rad / TILE, '#4ade80'); sfxAt(state, 'heal', u.x, u.y);
        for (const f of state.units) if (f.owner === u.owner && Math.hypot(f.x - u.x, f.y - u.y) <= rad) f.hp = Math.min(f.maxHp, f.hp + hv);
      } else if (od === 'freeze') {
        const rad = def.onDeathRad || 100, dur = def.onDeathVal || 3.5;
        addRing(state, u.x, u.y, rad / TILE, '#67e8f9', true, '#67e8f9', 0.30); sfxAt(state, 'frost', u.x, u.y);
        for (const e of state.units) if (e.owner !== u.owner && Math.hypot(e.x - u.x, e.y - u.y) <= rad) e.slowTimer = Math.max(e.slowTimer, dur);
      } else if (od === 'burn') {
        const rad = def.onDeathRad || 100, dps = def.onDeathVal || def.burnDps || 12, dur = def.burnDur || 4;
        addRing(state, u.x, u.y, rad / TILE, '#fb923c', true, '#fb923c', 0.28); sfxAt(state, 'boom', u.x, u.y);
        for (const e of state.units) if (e.owner !== u.owner && Math.hypot(e.x - u.x, e.y - u.y) <= rad) applyBurn(state, e, dps, dur, u.owner);
      } else if (od.startsWith('spawn:') && (u.owner === 1 || u.owner === 2)) {
        const spId = od.slice(6).trim(), cnt = Math.max(1, Math.round(def.onDeathVal || 1));
        if (data.UNITS[spId]) { for (let n = 0; n < cnt; n++) spawnUnit(data, state, u.owner, spId, u.x, u.y); addRing(state, u.x, u.y, 1.4, '#c4b5fd'); sfxAt(state, 'spawn', u.x, u.y); }
      }
    }
  }

  for (let i = state.buildings.length - 1; i >= 0; i--) if (state.buildings[i].hp <= 0) {
    const b = state.buildings[i]; state.gold[b.owner === 1 ? 2 : 1] += 4;
    addRing(state, b.x, b.y, 2.0, '#fb7185'); spawnDust(state, b.x, b.y); sfxAt(state, 'destroy', b.x, b.y);
    state.buildings.splice(i, 1); state.flow.timer = 0;
  }
  for (let i = state.effects.length - 1; i >= 0; i--) if ((state.effects[i].t += dt) >= state.effects[i].dur) state.effects.splice(i, 1);

  if (!state.pvpMode) updateAI(data, state, ui, dt);
  const p1C = state.buildings.filter(b => b.owner === 1).length, p2C = state.buildings.filter(b => b.owner === 2).length;
  if (p1C === 0 || p2C === 0) {
    state.over = true;
    const won = (state.myId === 1 ? p2C === 0 : p1C === 0);
    ui.onGameOver?.(won);
  }
}