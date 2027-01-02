
// sim.js — Core Simulation, Defense Wave Director, Shop Reroll Economy, Card Buffs, Terrain Modifiers & AI
import { TILE, SOFT_HAND, MAX_HAND, DRAW_INT, MAX_HEIGHT, REROLL_BASE, TOWER_DEFS, AI_PROFILES, FAITH_MAX, parseSpellEffects, RES_INFO, SHARDS } from './data.js';
import { mulberry32, shuffle, generateProceduralMap, pickMapType, ensurePortalTerrain } from './mapgen.js';
import { unitDef, mintCard, onDeploy, boomPos } from './upgrades.js';
import { stepAbilities } from './abilities.js';
import { stepEarth } from './earth.js';

export const FAITH_DMG_PER = 0.01; // +1% unit damage per Faith
const SKEL_EVERY = 5, SKEL_KILL_REQ = 5, GOBLIN_EVERY = 12;

const B_ADJ = new WeakMap();
const B_RATES = new WeakMap();
const STATE_CACHE = new WeakMap();

function getSC(state) {
  let sc = STATE_CACHE.get(state);
  if (!sc) {
    sc = {
      uById: new Map(), bById: new Map(), bMapVer: -1,
      propById: new Map(), pMapLen: -1,
      byOwn: { 1: [], 2: [], 3: [] }, bOwnVer: -1,
      tauntBldgs: [], tauntVer: -1,
      flatVer: -1, walk: null, height: null,
      radii: [], flies: [], wetUnits: [], wetDirty: true
    };
    STATE_CACHE.set(state, sc);
  }
  return sc;
}

function markFlowDirty(state, immediate = false) {
  state.flow.timer = immediate ? 0 : Math.min(state.flow.timer, 0.28);
}

export function markTerrainDirty(state, immediate = false) {
  state._gridVer = (state._gridVer || 0) + 1;
  markFlowDirty(state, immediate);
}

function syncFlatGrid(state) {
  const sc = getSC(state);
  const total = state.cols * state.rows, ver = state._gridVer || 0;
  if (!sc.walk || sc.walk.length !== total) {
    sc.walk = new Uint8Array(total);
    sc.height = new Uint8Array(total);
    sc.flatVer = -1;
  }
  if (sc.flatVer === ver) return sc;
  sc.flatVer = ver;
  const { cols, rows, land, rocks, heights } = state;
  const walk = sc.walk, height = sc.height;
  for (let y = 0, idx = 0; y < rows; y++) {
    const lRow = land[y], rRow = rocks[y], hRow = heights[y];
    for (let x = 0; x < cols; x++, idx++) {
      walk[idx] = (lRow[x] && !rRow[x]) ? 1 : 0;
      height[idx] = hRow[x];
    }
  }
  return sc;
}

export const getStructDef = (data, id) => data.STRUCTURES[id] || data.CARDS[id];
export const getHeight = (state, gx, gy) => (state?.heights && gx >= 0 && gx < state.cols && gy >= 0 && gy < state.rows) ? state.heights[gy][gx] : 0;
export const getRerollCost = (ps) => REROLL_BASE + 1 * (ps?.rerollTier || 0);
export const getTierMult = (tier = 1) => Math.pow(1.08, Math.max(0, tier - 14));

// faithdmg:N, gemdmg:N, appledmg:N, stonedmg:N, wheatdmg:N or golddmg:N in spellEffect = current stock x N (N is 3 if left off)
const DMG_SCALERS = { faithdmg:['faith', 'Faith'], gemdmg:['gem', 'Prisms'], appledmg:['food', 'Apples'], stonedmg:['stone', 'Stone'], wheatdmg:['wheat', 'Wheat'], golddmg:['gold', 'Gold'] };
export const hasScaleDmg = effs => Object.keys(DMG_SCALERS).some(k => effs.has(k));
export const getScaleDmg = (state, owner, effs) => Math.round(Object.entries(DMG_SCALERS).reduce((sum, [k, [res]]) =>
  sum + (effs.has(k) ? Math.floor(state[res]?.[owner] || 0) * (effs.get(k) ?? 3) : 0), 0));
export const scaleDmgLabel = (state, owner, effs) =>
  `(${Object.entries(DMG_SCALERS).filter(([k]) => effs.has(k)).map(([, v]) => v[1]).join(' + ')}: ${getScaleDmg(state, owner, effs)} dmg)`;

const GEM_SPELLS = new Set(['firegem', 'icegem', 'lightninggem', 'watergem']);
const ARROW_SPELLS = new Set(['hailofarrows', 'firearrows', 'elvenarrows']);

export function getCardBuffs(data, state, owner, cardId) {
  let dmg = 0, rad = 0;
  if (!state || !cardId) return { dmg, rad };
  const cid = cardId.toLowerCase();
  for (const b of state.buildings) {
    if (b.owner !== owner) continue;
    const sd = getStructDef(data, b.cardId);
    if (!sd?.buffCard) continue;
    const targets = String(sd.buffCard).toLowerCase().split(/[+|]/).map(s => s.trim()).filter(Boolean);
    if (targets.includes('*') || targets.includes(cid)) {
      dmg += sd.buffCardDmg || 0;
      rad += sd.buffCardRad || 0;
    }
  }
  const isGem = GEM_SPELLS.has(cid), isArrow = ARROW_SPELLS.has(cid);
  if (isGem || isArrow) {
    for (const u of state.units) {
      if (u.owner !== owner || u.hp <= 0) continue;
      const ud = unitDef(data, u);
      if (!ud) continue;
      if (isGem && ud.empowergems) {
        const v = ud.empowergems === true ? 20 : ud.empowergems;
        if (v > 0) { dmg += v; rad += v; }
      }
      if (isArrow && ud.empowerarrows) {
        const v = ud.empowerarrows === true ? 20 : ud.empowerarrows;
        if (v > 0) { dmg += v; rad += v; }
      }
    }
  }
  return { dmg, rad };
}

export function getOwnerUnitMultMap(data, state) {
  const ver = state.bldgVer || 0;
  if (state._unitMultVer === ver && state._unitMultMap) return state._unitMultMap;
  const map = { 1: {}, 2: {}, 3: {} };
  for (const b of state.buildings) {
    const sd = getStructDef(data, b.cardId);
    if (!sd?.buffUnits?.length || !sd.buffUnitPct) continue;
    const bonus = sd.buffUnitPct / 100;
    const om = map[b.owner] || (map[b.owner] = {});
    for (const uid of sd.buffUnits) om[uid] = (om[uid] || 1) + bonus; // additive: 10 totems at 3% = +30%
  }
  state._unitMultVer = ver;
  state._unitMultMap = map;
  return map;
}

export function getUnitTotemMult(data, state, owner, unitId) {
  if (!state || !unitId) return 1;
  const base = getOwnerUnitMultMap(data, state)[owner]?.[unitId] || 1;
  return unitId.toLowerCase() === 'chicken' ? base * (state.bonuses?.[owner]?.chickenMult || 1) : base;
}

function syncUnitTotemHp(data, state, u) {
  if (u.hp <= 0) return;
  const mult = getUnitTotemMult(data, state, u.owner, u.unitId);
  if (mult === (u.totemHpMult || 1)) return;
  if (!u.baseMaxHp) u.baseMaxHp = u.maxHp / (u.totemHpMult || 1);
  const newMax = Math.max(1, Math.round(u.baseMaxHp * mult));
  if (newMax !== u.maxHp) {
    u.hp = Math.max(1, Math.min(newMax, Math.round(u.hp * (newMax / u.maxHp))));
    u.maxHp = newMax;
  }
  u.totemHpMult = mult;
}

export function isoPos(gx, gy, z = 0) {
  const p = window.ART.gridToIso(gx, gy);
  return { x: p.x, y: p.y - z * ((window.ART && window.ART.ELEV_PX) || 7) };
}

export const isBlocked = (state, gx, gy) => gx < 0 || gx >= state.cols || gy < 0 || gy >= state.rows || !state.land[gy][gx] || state.rocks[gy][gx];
export const isWater = (state, gx, gy) => gx >= 0 && gx < state.cols && gy >= 0 && gy < state.rows && state.water[gy][gx];
export const isRoad = (state, gx, gy) => gx >= 0 && gx < state.cols && gy >= 0 && gy < state.rows && !!state.roads?.[gy]?.[gx];
export const canStepHeight = (state, gx0, gy0, gx1, gy1, maxStep = 1) => !isBlocked(state, gx1, gy1) && Math.abs(getHeight(state, gx1, gy1) - getHeight(state, gx0, gy0)) <= maxStep;
const inRect = (gx, gy, r) => gx >= r.gx && gx < r.gx + r.w && gy >= r.gy && gy < r.gy + r.h;
export const isVein = (state, gx, gy) => state.veins.some(v => inRect(gx, gy, v));
export const getBldgAt = (state, gx, gy) => state.buildings.find(b => inRect(gx, gy, b));
export const getTowerAt = (state, gx, gy) => state.mapTowers.find(t => inRect(gx, gy, t));
export const getPropAt = (state, gx, gy) => state.props.find(p => gx >= p.col && gx < p.col + 2 && gy >= p.r && gy < p.r + 2);
const rectsNear = (a, b, pad) => a.gx <= b.gx + b.w - 1 + pad && a.gx + a.w - 1 >= b.gx - pad && a.gy <= b.gy + b.h - 1 + pad && a.gy + a.h - 1 >= b.gy - pad;
export const mineOnVein = (state, foot) => state.veins.some(v => rectsNear(foot, v, 0));

function uncoverVeinsForBldg(state, removedBldg) {
  for (const v of state.veins) {
    if (v.covered && rectsNear(removedBldg, v, 0) && !state.buildings.some(o => o !== removedBldg && rectsNear(o, v, 0))) {
      v.covered = false;
      window.ART?.invalidateArea?.(v.gx, v.gy, v.gx + v.w, v.gy + v.h);
    }
  }
}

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

export function addPing(state, owner, x, y, netEv = true) {
  (state.pings ||= []).push({ owner, x, y, t: 0, dur: 4.0 });
  if (state.pings.length > 8) state.pings.shift();
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 32) {
    state.netEvents.push({ t:'ping', ow: owner, x: Math.round(x), y: Math.round(y) });
  }
}

export function addExplosion(state, x, y, r, color, shake = null, owner = 0, netEv = true) {
  state.effects.push({ type:'boom', x, y, r, color, shake, owner, seed: Math.random() * 100, t:0, dur:0.75 });
  if (netEv && state.pvpMode === 'host') state.netEvents.push({ t:'boom', x:Math.round(x), y:Math.round(y), r, col:color, sh:shake, own:owner });
}

function harvestKind(unitId) {
  const id = String(unitId).replace(/[_\s-]/g, '').toLowerCase();
  return id === 'miner' ? 'rock' : id === 'lumberjack' ? 'tree' : null;
}

export function addText(state, x, y, text, color, netEv = true) {
  state.effects.push({ type:'text', x, y, text, color, t:0, dur:1.0 });
  if (netEv && state.pvpMode === 'host') state.netEvents.push({ t:'txt', x:Math.round(x), y:Math.round(y), s:text, col:color });
}

export function addResText(state, x, y, text, color, owner = 1, oy = 0, netEv = true) {
  if (state.effects.length > 200) return;
  if (owner && owner !== state.myId) {
    if (netEv && state.pvpMode === 'host' && owner === 2 && state.netEvents.length < 40) {
      state.netEvents.push({ t:'rtxt', x:Math.round(x), y:Math.round(y), s:text, col:color, oy:Math.round(oy) });
    }
    return;
  }
  state.effects.push({ type:'rtxt', x, y, text, color, oy, t:0, dur:1.85 });
}

export function addArrows(state, x, y, rad, netEv = true) {
  if (state.effects.length < 200) state.effects.push({ type:'arrows', x, y, rad, seed: Math.random() * 100, t:0, dur:0.45 });
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 36) state.netEvents.push({ t:'arrows', x:Math.round(x), y:Math.round(y), r:Math.round(rad) });
}

export function addPelt(state, x, y, rad, color, netEv = true) {
  if (state.effects.length < 200) state.effects.push({ type:'pelt', x, y, rad, color, seed: Math.random() * 100, t:0, dur:0.65 });
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 36) state.netEvents.push({ t:'pelt', x:Math.round(x), y:Math.round(y), r:Math.round(rad), col:color });
}

export function addBolt(state, x1, y1, x2, y2, color = '#67e8f9', netEv = true) {
  if (state.effects.length < 180) state.effects.push({ type:'bolt', x1, y1, x2, y2, color, t:0, dur:0.22 });
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 36) {
    state.netEvents.push({ t:'bolt', x1:Math.round(x1), y1:Math.round(y1), x2:Math.round(x2), y2:Math.round(y2), col:color });
  }
}

export function addBeam(state, x, y, color = '#38bdf8', core = '#e0f2fe', h = 85, w = 10, dur = 0.7, netEv = true) {
  if (state.effects.length < 220) state.effects.push({ type:'beam', x, y, color, core, h, w, t:0, dur });
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 40) {
    state.netEvents.push({ t:'beam', x:Math.round(x), y:Math.round(y), col:color, c2:core, h, w, d:dur });
  }
}

export function addLaser(state, x, y, color = '#a855f7', core = '#f5d0fe', dur = 0.45, netEv = true) {
  if (state.effects.length < 220) state.effects.push({ type:'laser', x, y, color, core, t:0, dur });
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 40) {
    state.netEvents.push({ t:'laser', x:Math.round(x), y:Math.round(y), col:color, c2:core, d:dur });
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

export function addDmgNum(state, t, dmg, isB, netEv = true, crit = false, zOv = null) {
  const v = Math.round(dmg);
  if (v <= 0 || state.effects.length > 150) return;
  const z = zOv ?? (t.unitId === 'kingdomdragon' ? (t._popZ || state._kdPopZ || 100) : (isB ? 22 : 10));
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 24) {
    state.netEvents.push({ t:'dmg', x:Math.round(t.x), y:Math.round(t.y), v, isB, own:t.owner || 0, cr:crit ? 1 : 0, ...(z !== (isB ? 22 : 10) ? { z } : {}) });
  }
  const scary = t.owner === state.myId;
  state.effects.push({
    type:'dmg', x: t.x + (Math.random() - 0.5) * 14, y: t.y + (Math.random() - 0.5) * 10, z,
    vx: (Math.random() - 0.5) * 12, text: scary ? `-${v}` : `${v}`, color: scary ? (crit ? '#fb923c' : '#FF6E7F') : (crit ? '#fde047' : '#ffffff'),
    scary, big: crit || v >= 24, t: 0, dur: 0.65
  });
}

export function addHealNum(state, t, amt, isB, netEv = true, zOv = null) {
  const v = Math.round(amt);
  if (v <= 0 || state.effects.length > 150) return;
  const z = zOv ?? (t.unitId === 'kingdomdragon' ? (t._popZ || state._kdPopZ || 100) : (isB ? 22 : 10));
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 28) {
    state.netEvents.push({ t:'heal', x:Math.round(t.x), y:Math.round(t.y), v, isB, ...(z !== (isB ? 22 : 10) ? { z } : {}) });
  }
  state.effects.push({
    type:'dmg', x: t.x + (Math.random() - 0.5) * 14, y: t.y + (Math.random() - 0.5) * 10, z,
    vx: (Math.random() - 0.5) * 10, text: `+${v}`, color: '#4ade80',
    scary: false, big: v >= 24, t: 0, dur: 0.7
  });
}

// each shop slot gets its own price roll, within 25% of the card's cost
export const SHOP_JITTER = 0.25;
const rollJit = () => 1 + (Math.random() * 2 - 1) * SHOP_JITTER;
export const shopPrice = (data, ps, idx) => Math.round(data.CARDS[ps.shop[idx]].cost * (ps.jit?.[idx] ?? 1));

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

let COOP = false;
const foe = (a, b) => a !== b && !(COOP && a + b === 3);

function makePlayerState(data) {
  const deck = data.STARTER_DECK.length ? shuffle(data.STARTER_DECK).map(id => mintCard(data, id)) : Object.keys(data.CARDS).slice(0, 10).map(id => mintCard(data, id));
  return {
    drawPile: deck, discardPile: [], hand: [], drawTimer: 0, rerollTier: 0, jit: [rollJit(), rollJit(), rollJit()],
    shop: [rollShop(data, null), rollShop(data, null), rollShop(data, null)].filter(Boolean),
    drawCount: deck.length, discCount: 0, pendingChest: null
  };
}

export function buyShopCard(data, state, ui, owner, idx) {
  const ps = state.p[owner];
  const id = ps?.shop[idx];
  if (!id || !data.CARDS[id]) return false;
  const price = shopPrice(data, ps, idx);
  if (state.gold[owner] < price) return false;
  state.gold[owner] -= price;
  ps.shop[idx] = rollShop(data, state);
  (ps.jit ||= [])[idx] = rollJit();
  giveCardToHand(data, state, ui, owner, id);
  if (owner === state.myId) ui.onHudDirty?.();
  return true;
}

export function rerollShopCards(data, state, ui, owner) {
  const ps = state.p[owner];
  if (!ps) return false;
  const cost = getRerollCost(ps);
  if (state.gold[owner] < cost) return false;
  state.gold[owner] -= cost;
  ps.rerollTier = (ps.rerollTier || 0) + 1;
  const count = state.bonuses?.[owner]?.shopSlots || Math.max(3, ps.shop.length);
  ps.shop = Array.from({ length: count }, () => rollShop(data, state));
  ps.jit = Array.from({ length: count }, rollJit);
  if (owner === state.myId) ui.onHudDirty?.();
  return true;
}

export function initMatch(data, ui, { mode = null, diff = 'chill', seedOverride = null, gameMode = 'defense', mapType = 'random' } = {}) {
  const coop = !!mode && gameMode === 'defense';
  const activeMode = mode && !coop ? 'skirmish' : gameMode;
  const myId = mode === 'guest' ? 2 : 1, opId = coop ? 3 : (myId === 1 ? 2 : 1);
  COOP = window.CO_OP = coop;
  if (window.ART?.setLocalOwner) window.ART.setLocalOwner(myId);

  const prof = AI_PROFILES[diff] || AI_PROFILES.chill;
  const seed = seedOverride !== null ? seedOverride : Math.floor(Math.random() * 2147483647);
  const cols = 326, rows = 216;
  // nothing on foot crosses Two islands, so only a PvP skirmish gets it
  const allowSplit = !!mode && !coop;
  const type = mapType === 'random' || (mapType === 'split' && !allowSplit) ? pickMapType(seed, allowSplit) : mapType;
  const map = generateProceduralMap(seed, cols, rows, activeMode, type);
  const { land, rocks, water, roads, heights, depths, veins, towers: rawTowers, props, crystals, p1: p1Start, p2: p2Start } = map;

  const mapRng = mulberry32(seed ^ 0x9e3779b9);
  const shuffledBonuses = shuffle(Object.keys(TOWER_DEFS), mapRng);
  const mapTowers = rawTowers.map((t, i) => {
    const bKey = shuffledBonuses[i % shuffledBonuses.length], td = TOWER_DEFS[bKey];
    return { id:i+1, gx:t.gx, gy:t.gy, w:t.w||6, h:t.h||6, rad:4, p1:false, p2:false, bonus:bKey, name:td.name, desc:td.desc, sprite:td.sprite||'' };
  });

  const state = {
    cols, rows, ww: cols * TILE, wh: rows * TILE,
    pvpMode: mode, coop, gameMode: activeMode, myId, opId, netEvents: [],
    time: 0, over: false, diff, mapType: type, seed, land, rocks, water, roads, heights, depths,
    props, destroyedProps: new Set(), bldgVer: 1, _gridVer: 1,
    gold: { 1: 75, 2: mode ? 75 : prof.startGold },
    income: { 1: 0.6, 2: mode ? 0.6 : prof.baseInc },
    wheat: { 1: 0, 2: 0 }, wheatInc: { 1: 0, 2: 0 },
    stone: { 1: 0, 2: 0 }, stoneInc: { 1: 0, 2: 0 }, stoneTick: 0,
    food: { 1: 0, 2: 0 }, foodInc: { 1: 0, 2: 0 }, foodTick: 0,
    gem: { 1: 0, 2: 0 }, gemInc: { 1: 0, 2: 0 },
    faith: { 1: 0, 2: 0 }, faithInc: { 1: 0, 2: 0 },
    steel: { 1: 0, 2: 0 }, steelInc: { 1: 0, 2: 0 },
    ...Object.fromEntries(SHARDS.flatMap(t => [[`${t}shard`, { 1: 0, 2: 0 }], [`${t}shardInc`, { 1: 0, 2: 0 }]])),
    gems: { 1: [], 2: [] },
    lumber: { 1: 0, 2: 0 }, lumberInc: { 1: 0, 2: 0 },
    towerBonus: { 1: 0, 2: 0 }, kingdom: { 1: 0, 2: 0 }, kingdomRewards: { 1: {}, 2: {} }, peaceful: { 1: false, 2: false }, drawMult: { 1: 1, 2: 1 },
    goblinTimer: { 1: 0, 2: 0 }, skelTimer: { 1: 0, 2: 0 }, skelKills: { 1: 0, 2: 0 }, views: {},
    bonuses: {
      1:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0, shopSlots:3, chickenMult:1 },
      2:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0, shopSlots:3, chickenMult:1 }
    },
    veins, mapTowers, chests: [], chestTimer: 60, wildTimer: 25,
    buildings: [], units: [], projectiles: [], effects: [],
    p: { 1: makePlayerState(data), 2: makePlayerState(data) },
    aiPlayTimer: 2.0, aiShopTimer: prof.shopInt, selectedUnits: new Set(), nextId: 1,
    flow: { 1: null, 2: null, 3: null, timer: 0, queue: [], _q: null },
    flowTitan: { 1: null, 2: null, 3: null },
    sh: { cols: 0, rows: 0, buckets: [], dirty: true }, p1Start, p2Start, view: null,
    td: activeMode === 'defense' ? {
      wave: 1, tier: 1, phase: 'active', phaseTimer: 45, waveDur: 45, tierTimer: 0,
      spawnCd: 3.0, bossSpawned: 0, bossTarget: 1, antiStuckDmg: 25, antiStuckTick: 0,
      portals: [], flowPortal: null, flowPortalTitan: null
    } : null
  };

  if (mode !== 'guest') {
    for (let i = 0; i < 7; i++) {
      drawCardToHand(data, state, ui, 1, false);
      if (activeMode !== 'defense' || coop) drawCardToHand(data, state, ui, 2, false);
    }
    const pickBldg = (pref, bType) => data.STRUCTURES[pref] ? pref : Object.keys(data.STRUCTURES).find(k => data.STRUCTURES[k].bType === bType);
    const stB = pickBldg('barracks', 'barracks') || Object.keys(data.STRUCTURES)[0];
    const stE = pickBldg('farm', 'econ');
    const stT = pickBldg('watchtower', 'support');

    if (activeMode === 'defense') {
      for (const cr of crystals) placeNear(data, state, 1, 'crystal', cr.gx, cr.gy);
      if (stB) placeNear(data, state, 1, stB, p1Start.gx + 8, p1Start.gy - 2);
      if (stE) placeNear(data, state, 1, stE, p1Start.gx + 10, p1Start.gy - 10);
      if (stT) placeNear(data, state, 1, stT, p1Start.gx + 14, p1Start.gy + 4);
      if (coop) [[stB, 8, 14], [stE, 10, 22], [stT, 16, 16]].forEach(([id, x, y]) => id && placeNear(data, state, 2, id, p1Start.gx + x, p1Start.gy + y));
    } else {
      if (stB) { placeNear(data, state, 1, stB, p1Start.gx, p1Start.gy); placeNear(data, state, 2, stB, p2Start.gx, p2Start.gy); }
      if (stE) { placeNear(data, state, 1, stE, p1Start.gx - 5, p1Start.gy - 8); placeNear(data, state, 2, stE, p2Start.gx + 5, p2Start.gy - 8); }
      if (stT) { placeNear(data, state, 1, stT, p1Start.gx + 8, p1Start.gy + 1); if (mode === 'host' || prof.startTower) placeNear(data, state, 2, stT, p2Start.gx - 6, p2Start.gy + 1); }
    }
    for (const kind of wildKinds(data)) for (let i = 0; i < (WILD_START[kind] || 4); i++) spawnWildlife(data, state, kind);
  }

  if (window.ART.setHeights) window.ART.setHeights(heights, depths);
  const terrainCvs = window.ART.buildTerrain(cols, rows, land, rocks, water, veins, roads, heights, depths);
  if (activeMode === 'defense' && mode !== 'guest') startDefenseWave(data, state, ui, true);
  if (mode !== 'guest') recomputeFlow(state, data);
  return { state, terrainCvs };
}

export function addToHand(ps, id, balance = false) {
  const left = ps.hl || 0;
  const goLeft = balance ? (left <= ps.hand.length - left) : !!ps.preferLeft;
  if (goLeft) { ps.hand.unshift(id); ps.hl = left + 1; ps.la = (ps.la || 0) + 1; }
  else ps.hand.push(id);
}
export function removeFromHand(ps, idx) {
  if (idx < (ps.hl || 0)) ps.hl--;
  return ps.hand.splice(idx, 1)[0];
}

export function giveCardToHand(data, state, ui, owner, id, overflow = false) {
  if (!data.CARDS[id]) return null;
  id = mintCard(data, id); // every new copy starts blank
  const ps = state.p[owner];
  if (!overflow && ps.hand.length >= MAX_HAND) {
    ps.discardPile.push(id);
    if (owner === state.myId) addText(state, state.buildings.find(b => b.owner === state.myId)?.x || state.ww / 2, state.buildings.find(b => b.owner === state.myId)?.y || state.wh / 2, 'HAND 15 - BURNED!', '#fb7185');
    return null;
  }
  addToHand(ps, id);
  if (owner === state.myId) ui.onHudDirty?.();
  return id;
}

function hatchDragonEgg(data, state, ui, ow) {
  const isEgg = id => String(id || '').split('#')[0] === 'dragonegg';
  const ps = state.p[ow];
  const hCard = data.CARDS.hatchedegg;
  const hStruct = hCard?.kind === 'building' ? (hCard.structure || 'hatchedegg') : (data.STRUCTURES.hatchedegg ? 'hatchedegg' : null);
  const hUnit = hCard?.kind === 'unit' ? hCard.unit : (data.UNITS.hatchedegg ? 'hatchedegg' : null);
  let hudDirty = false, deckDirty = false;

  if (ps) {
    for (let i = ps.hand.length - 1; i >= 0; i--) {
      if (!isEgg(ps.hand[i])) continue;
      if (hCard) ps.hand[i] = mintCard(data, 'hatchedegg');
      else removeFromHand(ps, i);
      hudDirty = true;
    }
    for (const pile of [ps.drawPile, ps.discardPile]) {
      for (let i = pile.length - 1; i >= 0; i--) {
        if (!isEgg(pile[i])) continue;
        if (hCard) pile[i] = mintCard(data, 'hatchedegg');
        else pile.splice(i, 1);
        deckDirty = true;
      }
    }
  }

  for (let i = state.buildings.length - 1; i >= 0; i--) {
    const b = state.buildings[i];
    if (b.owner !== ow || (b.cardId !== 'dragonegg' && !isEgg(b.graveCard?.cardId))) continue;
    state.buildings.splice(i, 1);
    state.bldgVer = (state.bldgVer || 0) + 1;
    markFlowDirty(state, false);
    uncoverVeinsForBldg(state, b);
    addRing(state, b.x, b.y, 2.2, '#f5c451');
    spawnDust(state, b.x, b.y);
    sfxAt(state, 'levelup', b.x, b.y);
    if (hStruct) {
      const ok = placeBuilding(data, state, ow, hStruct, b.gx, b.gy, true, b.rot) || placeNear(data, state, ow, hStruct, b.gx, b.gy);
      if (ok && hCard && !hCard.exhaust) state.buildings[state.buildings.length - 1].graveCard = { owner: ow, cardId: 'hatchedegg' };
    } else if (hCard) {
      giveCardToHand(data, state, ui, ow, 'hatchedegg', true);
    }
  }

  for (let i = state.units.length - 1; i >= 0; i--) {
    const u = state.units[i];
    if (u.owner !== ow || (u.unitId !== 'dragonegg' && !isEgg(u.champ) && !isEgg(u.graveCard?.cardId))) continue;
    state.selectedUnits.delete(u.id);
    state.units.splice(i, 1);
    state.sh.dirty = true;
    addRing(state, u.x, u.y, 1.8, '#f5c451');
    sfxAt(state, 'levelup', u.x, u.y);
    if (hUnit && data.UNITS[hUnit]) {
      const nu = spawnUnit(data, state, ow, hUnit, u.x, u.y, { dmgMult:1, armor:0 }, null, false);
      if (nu && hCard && !hCard.exhaust) nu.graveCard = { owner: ow, cardId: 'hatchedegg' };
    } else if (hStruct) {
      const ok = placeNear(data, state, ow, hStruct, Math.floor(u.x / TILE), Math.floor(u.y / TILE));
      if (ok && hCard && !hCard.exhaust) state.buildings[state.buildings.length - 1].graveCard = { owner: ow, cardId: 'hatchedegg' };
    } else if (hCard) {
      giveCardToHand(data, state, ui, ow, 'hatchedegg', true);
    }
  }

  if (ow === state.myId) {
    if (hudDirty) ui.onHudDirty?.();
    if (deckDirty) ui.onDeckDirty?.();
  }
}

export function drawCardToHand(data, state, ui, owner, animate = true, ignoreSoftCap = false, isTimedDraw = false, fast = false) {
  const ps = state.p[owner];
  if (!ignoreSoftCap && ps.hand.length >= SOFT_HAND) return false;
  if (ps.drawPile.length === 0) {
    if (ps.discardPile.length === 0) return false;
    ps.drawPile = shuffle(ps.discardPile); ps.discardPile = [];
  }
  const cid = ps.drawPile.pop();
  if (!data.CARDS[cid]) return false;
  if (ps.hand.length >= MAX_HAND) { ps.discardPile.push(cid); if (owner === state.myId) ui.onSfxUI?.('draw'); return false; }
  addToHand(ps, cid, !animate);
  if (isTimedDraw && ps.rerollTier > 0) ps.rerollTier = Math.max(0, ps.rerollTier - 1);
  if (animate) {
    if (owner === state.myId) { ui.onDrawAnim?.(cid, fast); ui.onSfxUI?.('draw'); }
    else if (state.pvpMode === 'host' && owner === 2) state.netEvents.push({ t:'draw', id:cid, ...(fast ? { f:1 } : {}) });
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
  const removedId = removeFromHand(ps, idx);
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
  if (state.buildings.some(b => foe(b.owner, owner) && rectsNear(foot, b, 4))) return { ok:false };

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
  markTerrainDirty(state, false);
}

export function placeBuilding(data, state, owner, structId, gx, gy, free = false, rot = 0, graveCard = null) {
  const c = getStructDef(data, structId); if (!c) return false;
  const chk = canPlace(data, state, owner, structId, gx, gy, rot);
  if (!chk.ok) return false;
  const w = (rot ? c.h : c.w) || 2, h = (rot ? c.w : c.h) || 2;
  if (chk.needsFlatten) flattenFootprint(state, gx, gy, w, h, chk.targetH, !free);

  const cx = (gx + w / 2) * TILE, cy = (gy + h / 2) * TILE, hp = c.hp || 200;
  const bObj = {
    id: state.nextId++, owner, cardId: structId, gx, gy, w, h, rot: rot ? 1 : 0, x: cx, y: cy, lvl: 1, hp, maxHp: hp, oh: 0,
    timer: c.interval ? c.interval * 0.35 : 0, cardTimer: 0, atkCd: 0,
    dropT: free ? 1 : 0, dropDur: 0.28, landed: !!free,
    graveCard: (!free && graveCard) ? graveCard : null
  };
  state.buildings.push(bObj);
  state.bldgVer = (state.bldgVer || 0) + 1;
  for (const v of state.veins) {
    if (!v.covered && rectsNear(bObj, v, 0)) {
      v.covered = true;
      window.ART?.invalidateArea?.(v.gx, v.gy, v.gx + v.w, v.gy + v.h);
    }
  }
  const wUnit = c.workerUnit || (structId === 'forge' ? 'blacksmith' : (structId === 'quarry' ? 'miner' : ((structId === 'farm' || structId === 'estate') ? 'farmer' : '')));
  const wCount = c.workerUnit ? (c.workerCount || 1) : (structId === 'forge' ? 1 : (structId === 'quarry' ? 2 : 3));
  const workers = String(wUnit).split(/[|+]/).map(s => s.trim()).filter(id => data.UNITS[id])
    .flatMap(id => Array(wCount).fill(id));
  workers.forEach((id, i) => {
    const sx = cx + (workers.length === 1 ? (owner === 1 ? 28 : -28) : (i - (workers.length - 1) / 2) * 12);
    spawnUnit(data, state, owner, id, sx, cy, { dmgMult:1, armor:0 }, bObj, false);
  });
  if (!free) { addRing(state, cx, cy, Math.max(w, h) * 0.75, owner === 1 ? '#5eead4' : '#fb7185'); sfxAt(state, 'spawn', cx, cy); }
  markFlowDirty(state, false);
  return true;
}

function hasSpawnUnit(data, spec) {
  const s = String(spec || '').trim();
  if (!s) return false;
  if (data.UNITS[s]) return true;
  const low = s.toLowerCase();
  if (low === 'random' || low.startsWith('random!')) return true;
  if (low.includes('|')) return s.split('|').some(x => !!data.UNITS[x.trim()]);
  return false;
}

function resolveSpawnUnit(data, spec) {
  const s = String(spec || '').trim();
  if (!s) return null;
  if (data.UNITS[s]) return s;
  const low = s.toLowerCase();
  if (low === 'random' || low.startsWith('random!')) {
    const banned = new Set(['kingdomdragon']);
    if (low.startsWith('random!')) {
      for (const x of low.slice(7).split(/[|,]/)) if (x.trim()) banned.add(x.trim());
    }
    const pool = Object.keys(data.UNITS).filter(k => !banned.has(k.toLowerCase()));
    return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
  }
  if (low.includes('|')) {
    const opts = s.split('|').map(x => x.trim()).filter(x => !!data.UNITS[x]);
    return opts.length ? opts[Math.floor(Math.random() * opts.length)] : null;
  }
  return null;
}

const isRandomUnitSpec = spec => {
  const s = String(spec || '').trim().toLowerCase();
  return s === 'random' || s.startsWith('random!');
};

export const isTroopSpawner = (data, b) => { const c = getStructDef(data, b.cardId); return c?.bType === 'barracks' && hasSpawnUnit(data, c.unit); };

// point = { x, y, bldgId } to set, or null to clear. A friendly bldgId means "patrol that building".
export function setRallyPoint(data, state, owner, spawnerId, point) {
  const b = state.buildings.find(o => o.id === spawnerId && o.owner === owner);
  if (!b || !isTroopSpawner(data, b)) return false;
  if (!point) { b.rallyPoint = null; return true; }
  const target = point.bldgId ? state.buildings.find(o => o.id === point.bldgId && o.owner === owner) : null;
  b.rallyPoint = target ? { x: target.x, y: target.y, bldgId: target.id } : { x: point.x, y: point.y, bldgId: null };
  return true;
}

function sendToRally(u, rp) {
  // dest marks a rally march: trees and rocks in the way get attacked
  u.order = rp.bldgId
    ? { type:'patrol', bldgId: rp.bldgId, angle: Math.random() * Math.PI * 2, dest: { x: rp.x, y: rp.y } }
    : { type:'move', x: rp.x + (Math.random() - 0.5) * 40, y: rp.y + (Math.random() - 0.5) * 40 };
  if (!rp.bldgId) u.order.dest = { x: u.order.x, y: u.order.y };
}

// first tree or rock just ahead on the straight line to (tx, ty), looking no further than a cliff
function propInWay(state, u, tx, ty, maxStep) {
  const dx = tx - u.x, dy = ty - u.y, dist = Math.hypot(dx, dy);
  if (!dist) return null;
  const nx = dx / dist, ny = dy / dist, h0 = getHeight(state, Math.floor(u.x / TILE), Math.floor(u.y / TILE));
  for (let d = 6; d <= Math.min(dist, TILE * 1.6); d += 6) {
    for (const side of [0, 7, -7]) {
      const gx = Math.floor((u.x + nx * d - ny * side) / TILE), gy = Math.floor((u.y + ny * d + nx * side) / TILE);
      const pr = getPropAt(state, gx, gy);
      if (pr && pr.hp > 0 && Math.abs(getHeight(state, gx, gy) - h0) <= maxStep) return pr;
    }
    const gx = Math.floor((u.x + nx * d) / TILE), gy = Math.floor((u.y + ny * d) / TILE);
    if (isBlocked(state, gx, gy)) return null;
  }
  return null;
}

export function demolishBuilding(data, state, ui, owner, bldgId) {
  const idx = state.buildings.findIndex(b => b.id === bldgId && b.owner === owner);
  if (idx === -1) return false;
  const b = state.buildings[idx];
  if (b.cardId === 'crystal') return false;
  state.buildings.splice(idx, 1);
  state.bldgVer = (state.bldgVer || 0) + 1;
  markFlowDirty(state, false);
  uncoverVeinsForBldg(state, b);
  addRing(state, b.x, b.y, 1.8, '#fb7185');
  spawnDust(state, b.x, b.y);
  sfxAt(state, 'destroy', b.x, b.y);
  if (b.graveCard) {
    const gc = b.graveCard, gps = state.p[gc.owner];
    if (gps && data.CARDS[gc.cardId]) {
      gps.discardPile.push(gc.cardId);
      if (gc.owner === state.myId) ui.onDeckDirty?.();
    }
  }
  if (getStructDef(data, b.cardId)?.buffCard && b.owner === state.myId) ui.onHudDirty?.();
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

function buildFlow(state, targetOwner, maxStep = 1, reuseDist = null) {
  const { cols: COLS, rows: ROWS } = state, total = COLS * ROWS;
  const { walk, height } = syncFlatGrid(state);
  const dist = (reuseDist && reuseDist.length === total) ? reuseDist : new Int16Array(total);
  dist.fill(-1);
  let q = state.flow._q;
  if (!q || q.length !== total) q = state.flow._q = new Int32Array(total);
  let head = 0, tail = 0, seeded = 0;
  for (const b of state.buildings) if (COOP ? (targetOwner === 2 ? b.owner === 3 : b.owner < 3) : (b.owner === targetOwner || (targetOwner === 2 && b.owner === 3))) {
    for (let y = b.gy; y < b.gy + b.h; y++) for (let x = b.gx; x < b.gx + b.w; x++) {
      const idx = y * COLS + x; if (dist[idx] === -1) { dist[idx] = 0; q[tail++] = idx; seeded++; }
    }
  }
  if (seeded === 0) {
    for (const u of state.units) {
      const isEnemy = COOP ? (targetOwner === 2 ? u.owner === 3 && u.isWave : u.owner < 3) : u.owner === targetOwner || (targetOwner === 2 && u.isWave && u.owner === 3);
      if (!isEnemy || u.hp <= 0) continue;
      const ux = Math.max(0, Math.min(COLS - 1, Math.floor(u.x / TILE)));
      const uy = Math.max(0, Math.min(ROWS - 1, Math.floor(u.y / TILE)));
      let sx = -1, sy = -1;
      for (let rad = 0; rad <= 4 && sx === -1; rad++) {
        for (let dy = -rad; dy <= rad && sx === -1; dy++) for (let dx = -rad; dx <= rad; dx++) {
          const nx = ux + dx, ny = uy + dy;
          if (nx >= 0 && nx < COLS && ny >= 0 && ny < ROWS && walk[ny * COLS + nx]) { sx = nx; sy = ny; break; }
        }
      }
      if (sx !== -1) {
        const idx = sy * COLS + sx; if (dist[idx] === -1) { dist[idx] = 0; q[tail++] = idx; seeded++; }
      }
    }
    if (seeded === 0 && targetOwner === 2 && state.td?.portals?.length) {
      for (const pt of state.td.portals) {
        for (let y = pt.gy; y < pt.gy + 4; y++) for (let x = pt.gx; x < pt.gx + 4; x++) {
          if (x >= 0 && x < COLS && y >= 0 && y < ROWS && walk[y * COLS + x]) {
            const idx = y * COLS + x; if (dist[idx] === -1) { dist[idx] = 0; q[tail++] = idx; seeded++; }
          }
        }
      }
    }
  }
  while (head < tail) {
    const idx = q[head++], nd = dist[idx] + 1, x = idx % COLS, h0 = height[idx];
    if (x + 1 < COLS) { const n = idx + 1; if (dist[n] === -1 && walk[n] && Math.abs(height[n] - h0) <= maxStep) { dist[n] = nd; q[tail++] = n; } }
    if (x > 0)        { const n = idx - 1; if (dist[n] === -1 && walk[n] && Math.abs(height[n] - h0) <= maxStep) { dist[n] = nd; q[tail++] = n; } }
    if (idx + COLS < total) { const n = idx + COLS; if (dist[n] === -1 && walk[n] && Math.abs(height[n] - h0) <= maxStep) { dist[n] = nd; q[tail++] = n; } }
    if (idx >= COLS)        { const n = idx - COLS; if (dist[n] === -1 && walk[n] && Math.abs(height[n] - h0) <= maxStep) { dist[n] = nd; q[tail++] = n; } }
  }
  return dist;
}

function buildPortalFlow(state, maxStep = 1) {
  const { cols: COLS, rows: ROWS } = state, total = COLS * ROWS;
  const { walk, height } = syncFlatGrid(state);
  const dist = new Int16Array(total);
  dist.fill(-1);
  const portals = state.td?.portals || [];
  if (!portals.length) return dist;
  let q = state.flow._q;
  if (!q || q.length !== total) q = state.flow._q = new Int32Array(total);
  let head = 0, tail = 0;
  for (const pt of portals) {
    for (let y = pt.gy; y < pt.gy + 4; y++) for (let x = pt.gx; x < pt.gx + 4; x++) {
      if (x >= 0 && x < COLS && y >= 0 && y < ROWS && walk[y * COLS + x]) {
        const idx = y * COLS + x;
        if (dist[idx] === -1) { dist[idx] = 0; q[tail++] = idx; }
      }
    }
  }
  while (head < tail) {
    const idx = q[head++], nd = dist[idx] + 1, x = idx % COLS, h0 = height[idx];
    if (x + 1 < COLS) { const n = idx + 1; if (dist[n] === -1 && walk[n] && Math.abs(height[n] - h0) <= maxStep) { dist[n] = nd; q[tail++] = n; } }
    if (x > 0)        { const n = idx - 1; if (dist[n] === -1 && walk[n] && Math.abs(height[n] - h0) <= maxStep) { dist[n] = nd; q[tail++] = n; } }
    if (idx + COLS < total) { const n = idx + COLS; if (dist[n] === -1 && walk[n] && Math.abs(height[n] - h0) <= maxStep) { dist[n] = nd; q[tail++] = n; } }
    if (idx >= COLS)        { const n = idx - COLS; if (dist[n] === -1 && walk[n] && Math.abs(height[n] - h0) <= maxStep) { dist[n] = nd; q[tail++] = n; } }
  }
  return dist;
}

function getTitanFlowNeeds(state, data) {
  let needT1 = false, needT2 = false;
  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i];
    if (u.hp <= 0) continue;
    const def = data?.UNITS?.[u.unitId];
    if (def?.flying || !(def?.titan || u.isBoss)) continue;
    if (u.owner === 1 || (COOP && u.owner === 2)) needT1 = true;
    else if (u.owner === 2 || (u.owner === 3 && u.isWave)) needT2 = true;
    if (needT1 && needT2) break;
  }
  return { needT1, needT2 };
}

function runFlowJob(state, job) {
  if (COOP) {
    const titan = job[0] === 't', key = titan ? 'flowTitan' : 'flow', step = titan ? 3 : 1;
    if (job[1] === '1') state[key][1] = state[key][2] = buildFlow(state, 2, step, state[key][1]);
    else state[key][3] = buildFlow(state, 1, step, state[key][3]);
    return;
  }
  if (job === 'f1') {
    state.flow[1] = buildFlow(state, 2, 1, state.flow[1]);
  } else if (job === 'f2') {
    state.flow[2] = buildFlow(state, 1, 1, state.flow[2]);
    state.flow[3] = state.gameMode === 'defense' ? state.flow[2] : null;
  } else if (job === 't1') {
    state.flowTitan[1] = buildFlow(state, 2, 3, state.flowTitan[1]);
  } else if (job === 't2') {
    state.flowTitan[2] = buildFlow(state, 1, 3, state.flowTitan[2]);
    state.flowTitan[3] = state.gameMode === 'defense' ? state.flowTitan[2] : null;
  }
}

function stepFlow(data, state, dt) {
  const fl = state.flow;
  const q = fl.queue || (fl.queue = []);
  const { needT1, needT2 } = getTitanFlowNeeds(state, data);
  const enqueue = (job) => { if (!q.includes(job)) q.push(job); };
  const drop = (job) => { const idx = q.indexOf(job); if (idx !== -1) q.splice(idx, 1); };

  if ((fl.timer -= dt) <= 0) {
    fl.timer = state.gameMode === 'defense' ? 1.2 : 2.6;
    enqueue('f1');
    enqueue('f2');
    if (needT1) enqueue('t1'); else { state.flowTitan[1] = null; drop('t1'); }
    if (needT2) enqueue('t2'); else { state.flowTitan[2] = null; state.flowTitan[3] = null; drop('t2'); }
  } else {
    if (needT1 && !state.flowTitan[1]) enqueue('t1');
    else if (!needT1 && state.flowTitan[1]) { state.flowTitan[1] = null; drop('t1'); }
    if (needT2 && !state.flowTitan[2]) enqueue('t2');
    else if (!needT2 && state.flowTitan[2]) { state.flowTitan[2] = null; state.flowTitan[3] = null; drop('t2'); }
  }

  if (q.length > 0) runFlowJob(state, q.shift());
}

export function recomputeFlow(state, data = null) {
  if (state.flow.queue) state.flow.queue.length = 0;
  runFlowJob(state, 'f1');
  runFlowJob(state, 'f2');
  const { needT1, needT2 } = data ? getTitanFlowNeeds(state, data) : { needT1: true, needT2: true };
  if (needT1) runFlowJob(state, 't1'); else state.flowTitan[1] = null;
  if (needT2) runFlowJob(state, 't2'); else { state.flowTitan[2] = null; state.flowTitan[3] = null; }
}

export const adjBldgs = (state, b, fn) => {
  const ver = state.bldgVer || 0;
  let rec = B_ADJ.get(b);
  if (!rec || rec.ver !== ver) {
    rec = { ver, list: state.buildings.filter(o => o.owner === b.owner && o.id !== b.id && rectsNear(b, o, 2)) };
    B_ADJ.set(b, rec);
  }
  return fn ? rec.list.filter(fn) : rec.list;
};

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
    u._shIdx = i;
    const cx = Math.max(0, Math.min(sh.cols - 1, (u.x / SH_CELL) | 0));
    const cy = Math.max(0, Math.min(sh.rows - 1, (u.y / SH_CELL) | 0));
    sh.buckets[cy * sh.cols + cx].push(u);
  }
  sh.dirty = false;
}

function insertUnitInGrid(state, u) {
  const sh = state.sh;
  if (!sh.cols || sh.dirty || !u) return;
  u._shIdx = state.units.length - 1;
  const cx = Math.max(0, Math.min(sh.cols - 1, (u.x / SH_CELL) | 0));
  const cy = Math.max(0, Math.min(sh.rows - 1, (u.y / SH_CELL) | 0));
  sh.buckets[cy * sh.cols + cx].push(u);
}

function forEachUnitInRadius(state, x, y, rad, fn) {
  const sh = state.sh;
  if (!sh.cols || sh.dirty) buildSpatialGrid(state);
  const pad = rad + 16;
  const cx0 = Math.max(0, ((x - pad) / SH_CELL) | 0), cx1 = Math.min(sh.cols - 1, ((x + pad) / SH_CELL) | 0);
  const cy0 = Math.max(0, ((y - pad) / SH_CELL) | 0), cy1 = Math.min(sh.rows - 1, ((y + pad) / SH_CELL) | 0);
  const r2 = rad * rad;
  for (let cy = cy0; cy <= cy1; cy++) {
    const rowOff = cy * sh.cols;
    for (let cx = cx0; cx <= cx1; cx++) {
      const bkt = sh.buckets[rowOff + cx];
      for (let k = 0; k < bkt.length; k++) {
        const u = bkt[k];
        if (!u || u.hp <= 0) continue;
        const dx = u.x - x, dy = u.y - y;
        if (dx * dx + dy * dy <= r2) fn(u);
      }
    }
  }
}

function findNearestEnemyUnit(state, x, y, maxR, myOwner, skipWild = true) {
  const sh = state.sh;
  if (!sh.cols || sh.dirty) buildSpatialGrid(state);
  const pad = maxR + 16;
  const cx0 = Math.max(0, ((x - pad) / SH_CELL) | 0), cx1 = Math.min(sh.cols - 1, ((x + pad) / SH_CELL) | 0);
  const cy0 = Math.max(0, ((y - pad) / SH_CELL) | 0), cy1 = Math.min(sh.rows - 1, ((y + pad) / SH_CELL) | 0);
  let best = null, bestD2 = maxR * maxR;
  for (let cy = cy0; cy <= cy1; cy++) {
    const rowOff = cy * sh.cols;
    for (let cx = cx0; cx <= cx1; cx++) {
      const bkt = sh.buckets[rowOff + cx];
      for (let k = 0; k < bkt.length; k++) {
        const e = bkt[k];
        if (!e || e.hp <= 0 || !foe(e.owner, myOwner) || (skipWild && e.owner === 3 && !e.isWave)) continue;
        const dx = e.x - x, dy = e.y - y, d2 = dx * dx + dy * dy;
        if (d2 <= bestD2) { bestD2 = d2; best = e; }
      }
    }
  }
  return best;
}

const SCAN_INT = 0.77;
const PUSH_EVERY = 8;
function scanTarget(state, u, uById, x, y, r, dt) {
  let e = u.scanId ? uById.get(u.scanId) : null;
  const lost = u.scanId && (!e || e.hp <= 0 || !foe(e.owner, u.owner) || Math.hypot(e.x - x, e.y - y) > r);
  if ((u.scanCd = (u.scanCd || 0) - dt) <= 0 || lost) {
    u.scanCd = u.scanId === undefined ? Math.random() * SCAN_INT : SCAN_INT;
    e = findNearestEnemyUnit(state, x, y, r, u.owner, true);
    u.scanId = e ? e.id : null;
  }
  return e;
}

function scanEnemyBldg(state, u, bById, byOwn, x, y, maxR, dt) {
  let b = u.bScanId ? bById.get(u.bScanId) : null;
  const lost = u.bScanId && (!b || b.hp <= 0 || !foe(b.owner, u.owner) || Math.hypot(b.x - x, b.y - y) > maxR);
  if ((u.bScanCd = (u.bScanCd || 0) - dt) <= 0 || lost) {
    u.bScanCd = u.bScanId === undefined ? Math.random() * SCAN_INT : SCAN_INT;
    let best = null, bb2 = maxR * maxR;
    for (let ow = 1; ow <= 3; ow++) {
      if (!foe(ow, u.owner)) continue;
      const list = byOwn[ow];
      for (let i = 0; i < list.length; i++) {
        const cand = list[i];
        const dx = cand.x - x, dy = cand.y - y, d2 = dx * dx + dy * dy;
        if (d2 < bb2) { bb2 = d2; best = cand; }
      }
    }
    b = best;
    u.bScanId = b ? b.id : null;
  }
  return b;
}

function nothingToMarchOn(state, u, def, maxStep, hasEnemyBldg, hasEnemyUnit) {
  if (hasEnemyBldg[u.owner]) return false;
  if (def.flying) return !(u.owner === 1 && state.td?.portals?.length) && !hasEnemyUnit[u.owner];
  const fg = (maxStep > 1 && state.flowTitan?.[u.owner]) || state.flow[u.owner];
  const gx = Math.floor(u.x / TILE), gy = Math.floor(u.y / TILE);
  return !(fg?.[gy * state.cols + gx] > 0);
}

function canWalkToProp(state, x0, y0, pr) {
  const dx = pr.x - x0, dy = pr.y - y0, dist = Math.hypot(dx, dy);
  if (dist < 40) return true;
  const steps = Math.ceil(dist / 16);
  let prevH = getHeight(state, Math.floor(x0 / TILE), Math.floor(y0 / TILE));
  for (let i = 1; i < steps; i++) {
    const f = i / steps;
    if (f * dist > dist - 28) break;
    const sx = x0 + dx * f, sy = y0 + dy * f;
    const gx = Math.floor(sx / TILE), gy = Math.floor(sy / TILE);
    if (gx < 0 || gx >= state.cols || gy < 0 || gy >= state.rows || !state.land[gy][gx]) return false;
    const h = state.heights[gy][gx];
    if (Math.abs(h - prevH) > 1) return false;
    prevH = h;
  }
  return true;
}

export function isWorker(data, state, u) {
  const def = unitDef(data, u);
  if (!def?.worker) return false;
  return !(u.unitId?.toLowerCase() === 'chicken' && (state?.bonuses?.[u.owner]?.chickenMult || 1) > 1);
}

export function unitRadius(data, u) {
  const base = unitDef(data, u)?.r || 9;
  return u.isBoss ? Math.min(26, Math.round(base * 1.6)) : base;
}

const RALLY_OH = 15, RALLY_SPD = 1.15;

export function spawnUnit(data, state, owner, unitId, x, y, bonus = { dmgMult:1, armor:0 }, homeBldg = null, fromCard = false) {
  const def = data.UNITS[unitId]; if (!def) return null;
  const bns = state.bonuses[owner] || { hpMult:1, armor:0, overheal:0 };
  let ux = Math.max(TILE * 2, Math.min(state.ww - TILE * 2, x + (Math.random() - 0.5) * 22));
  let uy = Math.max(TILE * 2, Math.min(state.wh - TILE * 2, y + (Math.random() - 0.5) * 22));
  if (!def.flying && isBlocked(state, Math.floor(ux / TILE), Math.floor(uy / TILE))) { ux = x; uy = y; }
  const activeWorker = def.worker && !(unitId?.toLowerCase() === 'chicken' && (state.bonuses?.[owner]?.chickenMult || 1) > 1);
  const maxHp = Math.round(def.hp * (activeWorker ? 1 : bns.hpMult));
  let oh = (def.oh || 0) + (activeWorker ? 0 : bns.overheal);
  let spentSteel = false;
  if ((owner === 1 || owner === 2) && !activeWorker && (state.steel?.[owner] || 0) >= 3) {
    state.steel[owner] -= 3;
    oh += 20;
    spentSteel = true;
  }
  const u = {
    id: state.nextId++, owner, unitId, x: ux, y: uy, hp: maxHp, maxHp, baseMaxHp: maxHp, totemHpMult: 1,
    oh,
    dmg: Math.round(def.dmg * bonus.dmgMult), armor: def.armor + bonus.armor + (activeWorker ? 0 : bns.armor),
    atkCd: Math.random() * 0.2, bannerTimer: 0, slowTimer: 0, burnTimer: 0, burnDps: 0, burnTick: 0, burnOwner: 0,
    charmTimer: 0, charmOrigOwner: 0, workCd: 0, inWater: false, onRoad: false,
    facing: owner === 1 ? 1 : -1, walkPhase: Math.random() * 6, order: null,
    homeId: homeBldg ? homeBldg.id : null, homeX: homeBldg ? homeBldg.x : ux, homeY: homeBldg ? homeBldg.y : uy,
    wanderX: ux, wanderY: uy, wanderTimer: Math.random() * 2,
    dropT: fromCard ? 0 : 1, dropDur: 0.28, landed: !fromCard,
    isWave: false, isBoss: false, retreating: false, combatIdleT: 0, targetPropId: null, minerStallT: 0, minerScanCd: 0
  };
  if (unitId === 'kingdomdragon') {
    u._popZ = Math.round((def.sz || 180) * 0.68 * 0.82);
    state._kdPopZ = u._popZ;
  }
  if (def.rally > 0) u.rallyPending = true;
  syncUnitTotemHp(data, state, u);
  state.units.push(u);
  insertUnitInGrid(state, u);
  if (spentSteel) addResText(state, ux, uy, '-3 Steel', '#94a3b8', owner, 0);
  if (owner === 1 || owner === 2) {
    let oy = spentSteel ? 14 : 0;
    for (const [res, amt] of Object.entries(def.summonGain || {})) {
      const total = Math.max(0, (state[res]?.[owner] || 0) + amt);
      (state[res] ||= { 1: 0, 2: 0 })[owner] = res === 'faith' ? Math.min(FAITH_MAX, total) : total;
      addResText(state, ux, uy, `${amt > 0 ? '+' : ''}${amt} ${RES_INFO[res][0]}`, RES_INFO[res][1], owner, oy); oy += 14;
    }
  }
  return u;
}

function getSkeletonUnitId(data) {
  if (data.UNITS.Skeleton) return 'Skeleton';
  if (data.UNITS.skeleton) return 'skeleton';
  return Object.keys(data.UNITS).find(k => k.toLowerCase() === 'skeleton') || null;
}

function pickMonumentSpawnSpot(state, owner, flying = false, bonus = 'skeleton') {
  const view = owner === state.myId ? state.view : state.views?.[owner];
  if (view && view.w > 0 && view.h > 0 && window.ART?.isoToGrid) {
    const padX = view.w * 0.14, topPad = view.h * 0.16, botPad = view.h * 0.30;
    const minX = view.x + padX, spanX = Math.max(20, view.w - padX * 2);
    const minY = view.y + topPad, spanY = Math.max(20, view.h - topPad - botPad);
    const elevPx = window.ART.ELEV_PX || 7;
    for (let i = 0; i < 150; i++) {
      const ix = minX + Math.random() * spanX, iy = minY + Math.random() * spanY;
      let g = null;
      if (state.heights) {
        for (let z = MAX_HEIGHT; z >= 0; z--) {
          const cand = window.ART.isoToGrid(ix, iy + z * elevPx);
          const cgx = Math.floor(cand.gx), cgy = Math.floor(cand.gy);
          if (cgx >= 0 && cgx < state.cols && cgy >= 0 && cgy < state.rows && state.land[cgy][cgx] && state.heights[cgy][cgx] === z) { g = cand; break; }
        }
      }
      if (!g) g = window.ART.isoToGrid(ix, iy);
      const gx = Math.floor(g.gx), gy = Math.floor(g.gy);
      if (gx >= 4 && gx < state.cols - 4 && gy >= 4 && gy < state.rows - 4 &&
          state.land[gy]?.[gx] && (flying || (!state.rocks[gy][gx] && !state.water[gy][gx])) &&
          !getBldgAt(state, gx, gy) && !getTowerAt(state, gx, gy)) {
        return { x: (gx + 0.5) * TILE, y: (gy + 0.5) * TILE };
      }
    }
  }
  const towers = state.mapTowers.filter(t => t.bonus === bonus && t[`p${owner}`]);
  const bldgs = state.buildings.filter(b => b.owner === owner);
  const ref = towers[Math.floor(Math.random() * towers.length)] || bldgs[Math.floor(Math.random() * bldgs.length)];
  if (ref) {
    for (let rad = 3; rad <= 24; rad++) {
      for (let tries = 0; tries < 24; tries++) {
        const ang = Math.random() * Math.PI * 2;
        const gx = Math.round(ref.gx + ref.w / 2 + Math.cos(ang) * rad);
        const gy = Math.round(ref.gy + ref.h / 2 + Math.sin(ang) * rad);
        if (gx >= 4 && gx < state.cols - 4 && gy >= 4 && gy < state.rows - 4 &&
            state.land[gy]?.[gx] && (flying || (!state.rocks[gy][gx] && !state.water[gy][gx])) &&
            !getBldgAt(state, gx, gy) && !getTowerAt(state, gx, gy)) {
          return { x: (gx + 0.5) * TILE, y: (gy + 0.5) * TILE };
        }
      }
    }
  }
  return null;
}

function spawnMonumentSkeleton(data, state, owner) {
  const unitId = getSkeletonUnitId(data);
  if (!unitId) return false;
  const spot = pickMonumentSpawnSpot(state, owner, !!data.UNITS[unitId]?.flying);
  if (!spot) return false;
  const u = spawnUnit(data, state, owner, unitId, spot.x, spot.y, { dmgMult:1, armor:0 }, null, true);
  if (!u) return false;
  addRing(state, u.x, u.y, 1.4, '#c4b5fd');
  sfxAt(state, 'spawn', u.x, u.y);
  return true;
}

function stepSkeletonMonument(data, state, dt) {
  state.skelTimer ||= { 1: 0, 2: 0 };
  state.skelKills ||= { 1: 0, 2: 0 };
  for (const ow of [1, 2]) {
    const held = state.mapTowers.filter(t => t.bonus === 'skeleton' && t[`p${ow}`]).length;
    if (!held) { state.skelTimer[ow] = 0; state.skelKills[ow] = 0; continue; }
    state.skelTimer[ow] += dt * held;
    while (state.skelTimer[ow] >= SKEL_EVERY) {
      state.skelTimer[ow] -= SKEL_EVERY;
      spawnMonumentSkeleton(data, state, ow);
    }
  }
}

function spawnMonumentGoblin(data, state, owner) {
  const unitId = Object.keys(data.UNITS).find(k => k.toLowerCase() === 'goblin');
  if (!unitId) return;
  const spot = pickMonumentSpawnSpot(state, owner, !!data.UNITS[unitId].flying, 'goblin');
  if (!spot) return;
  const u = spawnUnit(data, state, owner, unitId, spot.x, spot.y, { dmgMult:1, armor:0 }, null, true);
  if (!u) return;
  addRing(state, u.x, u.y, 1.4, '#a3e635');
  sfxAt(state, 'spawn', u.x, u.y);
}

function stepGoblinMonument(data, state, dt) {
  state.goblinTimer ||= { 1: 0, 2: 0 };
  for (const ow of [1, 2]) {
    const held = state.mapTowers.filter(t => t.bonus === 'goblin' && t[`p${ow}`]).length;
    if (!held) { state.goblinTimer[ow] = 0; continue; }
    state.goblinTimer[ow] += dt * held;
    while (state.goblinTimer[ow] >= GOBLIN_EVERY) {
      state.goblinTimer[ow] -= GOBLIN_EVERY;
      spawnMonumentGoblin(data, state, ow);
    }
  }
}

function transformUnit(data, state, u, to) {
  if (u.hp <= 0 || u.isBoss) return false;
  let id = to;
  if (String(to).toLowerCase() === 'random') {
    const pool = Object.keys(data.UNITS).filter(k => k !== u.unitId && !data.UNITS[k].worker && !data.UNITS[k].titan);
    id = pool[Math.floor(Math.random() * pool.length)];
  }
  const def = data.UNITS[id];
  if (!def) return false;
  const hpLeft = Math.min(1, u.hp / u.maxHp);
  if (!def.flying && isBlocked(state, Math.floor(u.x / TILE), Math.floor(u.y / TILE))) {
    const open = findOpenSpot(state, u.x, u.y);
    if (open) { u.x = open.x; u.y = open.y; }
  }
  Object.assign(u, {
    unitId: id, owner: 3, maxHp: def.hp, hp: Math.max(1, Math.round(def.hp * hpLeft)), oh: 0, dmg: def.dmg, armor: def.armor,
    order: null, aggroId: null, scanId: null, bScanId: null, flyTgtId: null, targetPropId: null, isWave: false, retreating: false, charmWave: false, charmTimer: 0, charmOrigOwner: 0,
    bannerTimer: 0, homeId: null, homeX: u.x, homeY: u.y, wanderX: u.x, wanderY: u.y
  });
  u.baseMaxHp = def.hp;
  u.totemHpMult = 1;
  syncUnitTotemHp(data, state, u);
  state.selectedUnits.delete(u.id);
  addRing(state, u.x, u.y, 1.2, '#4ade80');
  return true;
}

const WILD_START = { deer:8, bear:5, dryad:4 }; // how many of each a match opens with; new kinds get 4

// anything marked wild in the unit data roams the map, as do these by id
const wildKinds = data => Object.keys(data.UNITS).filter(id =>
  data.UNITS[id].wild || data.UNITS[id].cls === 'wild' || ['deer', 'bear', 'dryad', 'treant', 'slime'].includes(id));

function spawnWildlife(data, state, kind, guardAt = null) {
  const def = data.UNITS[kind]; if (!def) return;
  const open = (x, y) => state.land[y]?.[x] && !state.rocks[y][x] && !state.water[y][x] && !getBldgAt(state, x, y) && !getTowerAt(state, x, y);
  for (let i = 0; i < 40; i++) {
    const gx = guardAt?.gx ?? 12 + Math.floor(Math.random() * Math.max(10, state.cols - 24)), gy = guardAt?.gy ?? 12 + Math.floor(Math.random() * Math.max(10, state.rows - 24));
    if (!open(gx, gy)) continue;
    // deer arrive as a herd of three, which counts as one spawn
    const herd = state.nextId;
    for (const [dx, dy] of kind === 'deer' && !guardAt ? [[0, 0], [2, 1], [-1, 2]] : [[0, 0]]) {
      const ok = open(gx + dx, gy + dy), wx = (gx + (ok ? dx : 0) + 0.5) * TILE, wy = (gy + (ok ? dy : 0) + 0.5) * TILE;
      const wu = {
        id: state.nextId++, herd, guard: !!guardAt, owner: 3, unitId: kind, x: wx, y: wy, homeX: wx, homeY: wy,
        hp: def.hp, maxHp: def.hp, baseMaxHp: def.hp, totemHpMult: 1, oh: 0, dmg: def.dmg, armor: def.armor,
        atkCd: 0, bannerTimer: 0, slowTimer: 0, burnTimer: 0, burnDps: 0, burnTick: 0, burnOwner: 0,
        charmTimer: 0, charmOrigOwner: 0, inWater: false, onRoad: false,
        facing: Math.random() < 0.5 ? 1 : -1, walkPhase: Math.random() * 6, order: null,
        fleeTimer: 0, aggroId: null, wanderTimer: Math.random() * 3, dropT: 1, dropDur: 0.28, landed: true,
        isWave: false, isBoss: false, retreating: false, combatIdleT: 0
      };
      state.units.push(wu);
      insertUnitInGrid(state, wu);
    }
    return;
  }
}

function spawnChestInView(state) {
  let picked = null;
  const view = state.view;
  if (view && window.ART?.isoToGrid) {
    const padX = view.w * 0.14, topPad = view.h * 0.16, botPad = view.h * 0.30;
    const minX = view.x + padX, spanX = Math.max(20, view.w - padX * 2);
    const minY = view.y + topPad, spanY = Math.max(20, view.h - topPad - botPad);
    const elevPx = window.ART.ELEV_PX || 7;
    for (let i = 0; i < 100 && !picked; i++) {
      const ix = minX + Math.random() * spanX, iy = minY + Math.random() * spanY;
      let g = null;
      if (state.heights) {
        for (let z = MAX_HEIGHT; z >= 0; z--) {
          const cand = window.ART.isoToGrid(ix, iy + z * elevPx);
          const cgx = Math.floor(cand.gx), cgy = Math.floor(cand.gy);
          if (cgx >= 0 && cgx < state.cols && cgy >= 0 && cgy < state.rows && state.land[cgy][cgx] && state.heights[cgy][cgx] === z) { g = cand; break; }
        }
      }
      if (!g) g = window.ART.isoToGrid(ix, iy);
      const gx = Math.floor(g.gx), gy = Math.floor(g.gy);
      if (gx >= 4 && gx < state.cols - 4 && gy >= 4 && gy < state.rows - 4 &&
          state.land[gy]?.[gx] && !state.rocks[gy][gx] && !state.water[gy][gx] &&
          !getBldgAt(state, gx, gy) && !getTowerAt(state, gx, gy)) {
        picked = { x: (gx + 0.5) * TILE, y: (gy + 0.5) * TILE };
      }
    }
  }
  if (!picked) {
    const anchors = state.buildings.filter(b => b.cardId === 'crystal');
    const ref = anchors[Math.floor(Math.random() * anchors.length)] || state.buildings.find(b => b.owner === 1);
    if (ref) {
      for (let rad = 5; rad <= 22 && !picked; rad += 2) {
        for (let tries = 0; tries < 24; tries++) {
          const ang = Math.random() * Math.PI * 2;
          const gx = Math.round(ref.gx + ref.w / 2 + Math.cos(ang) * rad);
          const gy = Math.round(ref.gy + ref.h / 2 + Math.sin(ang) * rad);
          if (gx >= 4 && gx < state.cols - 4 && gy >= 4 && gy < state.rows - 4 &&
              state.land[gy]?.[gx] && !state.rocks[gy][gx] && !state.water[gy][gx] &&
              !getBldgAt(state, gx, gy) && !getTowerAt(state, gx, gy)) {
            picked = { x: (gx + 0.5) * TILE, y: (gy + 0.5) * TILE }; break;
          }
        }
      }
    }
  }
  if (picked) {
    state.chests.push({ id: state.nextId++, x: picked.x, y: picked.y, beaconT: 12.0 });
    state.effects.push({ type:'beacon', x: picked.x, y: picked.y, t: 0, dur: 4.5 });
    addRing(state, picked.x, picked.y, 2.8, '#f5c451', true, 'rgba(245,196,81,0.35)', 0.9);
    sfxAt(state, 'levelup', picked.x, picked.y);
  }
}

function walkableFrom(state, anchors) {
  const { cols, rows, land, rocks, heights } = state, reach = new Uint8Array(cols * rows), q = [];
  const open = (x, y) => x >= 0 && x < cols && y >= 0 && y < rows && land[y][x] && !rocks[y][x];
  const add = (x, y) => { if (!reach[y * cols + x]) { reach[y * cols + x] = 1; q.push(x, y); } };
  for (const c of anchors) for (let y = c.gy - 1; y <= c.gy + c.h; y++) for (let x = c.gx - 1; x <= c.gx + c.w; x++) if (open(x, y)) add(x, y);
  for (let i = 0; i < q.length; i += 2) {
    const x = q[i], y = q[i + 1];
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]])
      if (open(nx, ny) && Math.abs(heights[ny][nx] - heights[y][x]) <= 1) add(nx, ny);
  }
  return reach;
}

function pickWavePortals(state, count) {
  const crystals = state.buildings.filter(b => b.cardId === 'crystal');
  const anchors = crystals.length ? crystals : state.buildings.filter(b => b.owner === 1);
  const portals = [];
  const minDist = Math.min(48, Math.floor(state.cols * 0.14));
  const reach = walkableFrom(state, anchors);
  const okSpot = (gx, gy, dist, gap) => {
    if (gx < 10 || gx >= state.cols - 14 || gy < 10 || gy >= state.rows - 14) return false;
    if (anchors.some(c => Math.hypot((gx + 2) - (c.gx + c.w / 2), (gy + 2) - (c.gy + c.h / 2)) < dist)) return false;
    if (portals.some(p => Math.hypot(p.gx - gx, p.gy - gy) < gap)) return false;
    for (let y = gy; y < gy + 4; y++) for (let x = gx; x < gx + 4; x++) {
      if (getBldgAt(state, x, y) || getTowerAt(state, x, y) || isVein(state, x, y)) return false;
      if (!reach[y * state.cols + x] || state.water[y][x] || state.heights[y][x] !== state.heights[gy][gx]) return false;
    }
    return true;
  };
  for (let i = 0; i < count; i++) {
    for (const [dist, gap] of [[minDist, 32], [minDist / 2, 12]]) {
      let picked = null;
      for (let t = 0; t < 600 && !picked; t++) {
        const gx = (12 + Math.floor(Math.random() * (state.cols - 28))) & ~1;
        const gy = (12 + Math.floor(Math.random() * (state.rows - 28))) & ~1;
        if (okSpot(gx, gy, dist, gap)) picked = { id: i + 1, gx, gy, x: (gx + 2) * TILE, y: (gy + 2) * TILE, warn: 2.5 };
      }
      if (picked) { portals.push(picked); break; }
    }
  }
  return portals;
}

function startDefenseWave(data, state, ui, isInitial = false) {
  const td = state.td;
  if (!td) return;
  let removedAny = false;
  for (let i = state.units.length - 1; i >= 0; i--) {
    const u = state.units[i];
    if (u.isWave && !(u.campWorker && state.buildings.some(b => b.id === u.homeId))) {
      addRing(state, u.x, u.y, 0.9, '#c084fc');
      state.selectedUnits.delete(u.id);
      state.units.splice(i, 1);
      removedAny = true;
    }
  }
  if (removedAny) state.sh.dirty = true;
  state.projectiles = state.projectiles.filter(p => !p.attUnit?.isWave);

  const pCount = td.wave <= 2 ? 2 : 3;
  td.waveDur = Math.min(75, 45 + (td.wave - 1) * 5);
  td.phase = 'active';
  td.phaseTimer = td.waveDur;
  td.bossSpawned = 0;
  td.bossTarget = td.wave <= 3 ? 1 : 2;
  td.antiStuckDmg = 25;
  td.antiStuckTick = 0;
  td.spawnCd = 2.6;
  td.structSpawned = 0;
  td.structTarget = td.tier <= 2 ? td.tier + 3 : 20 + Math.max(0, td.tier - 4);
  td.portals = pickWavePortals(state, pCount);
  td.flowPortal = null;
  td.flowPortalTitan = null;
  for (const pt of td.portals) addRing(state, pt.x, pt.y, 2.5, '#fb7185');
  const totemId = data.STRUCTURES.goblin_totem ? 'goblin_totem' : (data.STRUCTURES.goblintotem ? 'goblintotem' : null);
  const totemCount = td.wave >= 5 ? td.wave - 4 : 0;
  if (totemId && totemCount > 0 && td.portals.length) {
    for (let i = 0; i < totemCount; i++) {
      let placed = false;
      for (const maxR of [15, 28]) {
        for (let p = 0; p < td.portals.length && !placed; p++) {
          const pt = td.portals[(i + p) % td.portals.length];
          placed = spawnWaveStructure(data, state, pt, totemId, maxR);
        }
        if (placed) break;
      }
    }
  }
  markFlowDirty(state, true);
  if (!isInitial) ui.onSfxUI?.('waveStart');
}

function rollWaveMobId(data, tier, asBoss = false) {
  const all = Object.entries(data.UNITS).filter(([, u]) => u.mobTier > 0 && u.mobTier <= tier);
  if (!all.length) return null;
  let pool = asBoss ? all.filter(([, u]) => u.mobBoss) : all;
  if (asBoss && !pool.length) {
    pool = [...all].sort((a, b) => b[1].hp - a[1].hp).slice(0, 2);
  }
  const tot = pool.reduce((s, [, u]) => s + Math.max(0.1, u.mobWeight || 10), 0);
  let r = Math.random() * tot;
  for (const [id, u] of pool) { r -= Math.max(0.1, u.mobWeight || 10); if (r <= 0) return id; }
  return pool[0][0];
}

function spawnWaveMob(data, state, portal, asBoss = false) {
  const td = state.td;
  const unitId = rollWaveMobId(data, td.tier, asBoss);
  if (!unitId) return null;
  const def = data.UNITS[unitId];
  const tierMult = getTierMult(td.tier);
  const bossHpMult = asBoss ? 4.5 : 1;
  const bossDmgMult = asBoss ? 2.0 : 1;
  const u = spawnUnit(data, state, 3, unitId, portal.x, portal.y, { dmgMult: tierMult * bossDmgMult, armor: asBoss ? 3 : 0 }, null, true);
  if (!u) return null;
  u.isWave = true;
  u.isBoss = !!asBoss;
  u.retreating = false;
  u.combatIdleT = 0;
  u.hp = Math.round(def.hp * tierMult * bossHpMult);
  u.maxHp = u.hp;
  u.dmg = Math.round(def.dmg * tierMult * bossDmgMult);
  u.baseMaxHp = u.maxHp;
  u.totemHpMult = 1;
  syncUnitTotemHp(data, state, u);
  u.facing = -1;
  if (asBoss) {
    addRing(state, u.x, u.y, 2.8, '#fb7185');
    addText(state, u.x, u.y, `BOSS: ${data.UNIT_NAMES[unitId] || unitId}!`, '#fb7185');
    sfxAt(state, 'levelup', u.x, u.y);
  }
  return u;
}

function spawnWaveStructure(data, state, portal, forcedId = null, maxRadius = 15) {
  const tier = state.td.tier;
  let id = forcedId;
  if (!id) {
    const pool = Object.entries(data.STRUCTURES).filter(([, s]) => s.mobTier > 0 && s.mobTier <= tier);
    if (!pool.length) return false;
    let roll = Math.random() * pool.reduce((sum, [, s]) => sum + Math.max(0.1, s.mobWeight), 0);
    [id] = pool.find(([, s]) => (roll -= Math.max(0.1, s.mobWeight)) <= 0) || pool[0];
  }
  if (!id || !data.STRUCTURES[id]) return false;
  for (let t = 0; t < 160; t++) {
    const a = Math.random() * Math.PI * 2, r = 5 + Math.random() * Math.max(5, maxRadius - 5);
    const gx = Math.round(portal.gx + Math.cos(a) * r), gy = Math.round(portal.gy + Math.sin(a) * r);
    if (!canPlace(data, state, 3, id, gx, gy).ok || findPath(state, portal.gx + 2, portal.gy + 2, gx, gy, 1).partial) continue;
    if (!placeBuilding(data, state, 3, id, gx, gy)) continue;
    const b = state.buildings[state.buildings.length - 1];
    b.isWave = true;
    b.hp = b.maxHp = Math.round(b.maxHp * getTierMult(tier));
    // workers that came with the structure belong to the wave, not the neutral wildlife
    for (const u of state.units) if (u.homeId === b.id) {
      const def = unitDef(data, u), mult = getTierMult(tier);
      u.isWave = true;
      u.campWorker = !!def.worker; // stays at its structure, so it doesn't hold up the wave
      u.hp = u.maxHp = u.baseMaxHp = Math.round(def.hp * mult);
      u.dmg = Math.round(def.dmg * mult);
      u.totemHpMult = 1;
      syncUnitTotemHp(data, state, u);
    }
    addRing(state, b.x, b.y, 2.8, '#fb7185');
    addText(state, b.x, b.y, `${data.STRUCTURES[id].name}!`, '#fb7185');
    return true;
  }
  return false;
}

function stepWaveStructure(data, state, b, c, dt) {
  const mult = getTierMult(state.td?.tier || 1);
  if (hasSpawnUnit(data, c.unit) && state.td?.phase === 'active' && (b.timer += dt) >= (c.interval || 9)) {
    b.timer = 0;
    for (let i = 0; i < c.count; i++) {
      const uid = resolveSpawnUnit(data, c.unit);
      if (!uid) continue;
      const u = spawnUnit(data, state, 3, uid, b.x, (b.gy + b.h) * TILE + 10, { dmgMult: mult, armor: 0 }, null, true);
      if (!u) continue;
      u.isWave = true; u.isBoss = false; u.retreating = false; u.combatIdleT = 0;
      u.hp = u.maxHp = Math.round(data.UNITS[uid].hp * mult);
      u.dmg = Math.round(data.UNITS[uid].dmg * mult);
      u.baseMaxHp = u.maxHp;
      u.totemHpMult = 1;
      syncUnitTotemHp(data, state, u);
    }
    sfxAt(state, 'spawn', b.x, b.y);
  }
  if (c.range && (b.atkCd -= dt) <= 0) {
    const best = findNearestEnemyUnit(state, b.x, b.y, c.range, 3, true);
    if (best) {
      b.atkCd = c.cd || 1; sfxAt(state, 'bow', b.x, b.y);
      const pSz = c.projSize || (c.splash ? 7 : 5);
      state.projectiles.push({
        owner:3, x:b.x, y:b.y, target:best, tx:best.x, ty:best.y, isB:false, isProp:false, spd:c.projSpd || 390, dmg:(c.dmg || 15) * mult, ap:true,
        splash:c.splash || 0, sm:splashMult(c), color:c.projColor || '#fda4af', pw:pSz, ph:c.splash ? pSz : Math.max(2, Math.round(pSz * 0.6)),
        burnDps:c.burnDps || 0, burnDur:c.burnDur || 0, freeze:c.freeze || 0, chain:c.chain || 0, chainRange:c.chainRange || 130, chainMult:c.chainMult || 0.75
      });
    }
  }
  if (c.healPerSec > 0 && (b.healT = (b.healT || 0) + dt) >= 1) {
    b.healT -= 1;
    forEachUnitInRadius(state, b.x, b.y, c.healRadius || 120, u => {
      if (u.owner === 3 && u.isWave && u.hp < u.maxHp) { const h = Math.min(c.healPerSec, u.maxHp - u.hp); u.hp += h; addHealNum(state, u, h); }
    });
  }
}

function clearWaveStructures(state) {
  let changed = false;
  for (let i = state.buildings.length - 1; i >= 0; i--) {
    const b = state.buildings[i];
    if (!b.isWave) continue;
    addRing(state, b.x, b.y, 2.0, '#c084fc');
    state.buildings.splice(i, 1); changed = true;
    uncoverVeinsForBldg(state, b);
  }
  if (changed) { state.bldgVer = (state.bldgVer || 0) + 1; markFlowDirty(state, false); }
}

function warpBoss(state, u) {
  const crystals = state.buildings.filter(b => b.cardId === 'crystal');
  const targets = crystals.length ? crystals : state.buildings.filter(b => b.owner === 1);
  if (!targets.length) { u.combatIdleT = 0; return; }
  const fg = state.flowTitan?.[3] || state.flow[3] || state.flow[2];
  let dest = null;
  if (fg) {
    for (let t = 0; t < 160; t++) {
      const ref = targets[Math.floor(Math.random() * targets.length)];
      const gx = ref.gx + Math.floor(Math.random() * 28) - 14;
      const gy = ref.gy + Math.floor(Math.random() * 28) - 14;
      if (gx >= 2 && gx < state.cols - 2 && gy >= 2 && gy < state.rows - 2 && state.land[gy][gx] && !state.rocks[gy][gx] && !state.water[gy][gx]) {
        const d = fg[gy * state.cols + gx];
        if (d >= 7 && d <= 20) { dest = { x: (gx + 0.5) * TILE, y: (gy + 0.5) * TILE }; break; }
      }
    }
  }
  if (!dest) {
    const ref = targets[Math.floor(Math.random() * targets.length)];
    for (let rad = 2; rad <= 10 && !dest; rad++) {
      for (let dy = -rad; dy <= rad && !dest; dy++) for (let dx = -rad; dx <= rad; dx++) {
        const gx = ref.gx + Math.floor(ref.w / 2) + dx, gy = ref.gy + Math.floor(ref.h / 2) + dy;
        if (gx >= 2 && gx < state.cols - 2 && gy >= 2 && gy < state.rows - 2 && state.land[gy][gx] && !state.rocks[gy][gx]) {
          dest = { x: (gx + 0.5) * TILE, y: (gy + 0.5) * TILE }; break;
        }
      }
    }
  }
  if (dest) {
    addRing(state, u.x, u.y, 2.2, '#c084fc');
    u.x = dest.x; u.y = dest.y; u.order = null; u.combatIdleT = 0;
    addRing(state, u.x, u.y, 2.4, '#fb7185');
    addText(state, u.x, u.y, 'BOSS WARP!', '#fb7185');
    sfxAt(state, 'levelup', u.x, u.y);
  } else {
    u.combatIdleT = 0;
  }
}

const TRASH_RATE = 1.25;
function updateDefense(data, state, ui, dt) {
  const td = state.td;
  if (!td) return;

  for (const pt of td.portals) if (pt.warn > 0) pt.warn = Math.max(0, pt.warn - dt);

  if (td.phase === 'active') {
    td.tierTimer += dt;
    if (td.tierTimer >= 45) {
      td.tierTimer -= 45;
      td.tier++;
      ui.onTierUp?.(td.tier, false);
    }

    td.phaseTimer -= dt;
    const prog = Math.min(1, Math.max(0, 1 - td.phaseTimer / td.waveDur));
    const readyPortals = td.portals.filter(p => p.warn <= 0);
    const anyPortal = () => readyPortals[Math.floor(Math.random() * readyPortals.length)];
    if (readyPortals.length && (td.structSpawned || 0) < (td.structTarget || 0) && prog >= 0.6 * td.structSpawned / td.structTarget) {
      if (spawnWaveStructure(data, state, anyPortal(), null, td.structTarget >= 20 ? 25 : 15)) td.structSpawned++;
    }

    if (readyPortals.length && (td.spawnCd -= dt) <= 0) {
      const baseInt = prog < 0.35 ? 2.3 : (prog < 0.75 ? 1.4 : 0.9);
      const tierRate = Math.min(8, Math.pow(4, (td.tier - 1) / 5));
      td.spawnCd = baseInt / tierRate * (0.85 + Math.random() * 0.3) / TRASH_RATE;
      const pt = readyPortals[Math.floor(Math.random() * readyPortals.length)];
      const cnt = prog >= 0.75 ? 2 : 1;
      for (let i = 0; i < cnt; i++) spawnWaveMob(data, state, pt, false);

      if (prog >= 0.78 && td.bossSpawned < td.bossTarget) {
        td.bossSpawned++;
        spawnWaveMob(data, state, pt, true);
      }
    }

    if (td.phaseTimer <= 0) {
      while (td.bossSpawned < td.bossTarget && td.portals.length) {
        td.bossSpawned++;
        spawnWaveMob(data, state, td.portals[Math.floor(Math.random() * td.portals.length)], true);
      }
      td.phase = 'cleanup';
      td.phaseTimer = 0;
      td.antiStuckDmg = 25;
      td.antiStuckTick = 0;
    }
  } else if (td.phase === 'cleanup') {
    const waveMobs = state.units.filter(u => u.isWave && !u.campWorker);
    if (waveMobs.length === 0) {
      const clearedWave = td.wave;
      td.phase = 'rest';
      td.phaseTimer = 7.0;
      td.portals = [];
      markFlowDirty(state, false);
      ui.onWaveClear?.(clearedWave);
    } else if (waveMobs.length < 5) {
      const nonBoss = waveMobs.filter(u => !u.isBoss);
      if (nonBoss.length > 0 && (td.antiStuckTick += dt) >= 1.2) {
        td.antiStuckTick -= 1.2;
        for (const u of nonBoss) {
          dealRaw(u, td.antiStuckDmg);
          addDmgNum(state, u, td.antiStuckDmg, false);
          addRing(state, u.x, u.y, 0.9, '#f5c451');
        }
        td.antiStuckDmg *= 2;
      }
    }
  } else if (td.phase === 'retreat') {
    let waveRemaining = false;
    for (const u of state.units) {
      if (u.isWave) {
        waveRemaining = true;
        if (u.owner === 3 && !u.retreating) {
          u.retreating = true; u.order = null; u.aggroId = null; u.scanId = null; u.combatIdleT = 0;
        }
      }
    }
    td.phaseTimer -= dt;
    if (!waveRemaining) {
      clearWaveStructures(state);
      td.phase = 'rest';
      td.phaseTimer = Math.min(td.phaseTimer, 4.0);
      td.portals = [];
      td.flowPortal = null;
      td.flowPortalTitan = null;
      markFlowDirty(state, false);
    } else if (td.phaseTimer <= 0) {
      td.wave++;
      startDefenseWave(data, state, ui, false);
    }
  } else if (td.phase === 'rest') {
    td.phaseTimer -= dt;
    if (td.phaseTimer <= 0) {
      td.wave++;
      startDefenseWave(data, state, ui, false);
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
  markTerrainDirty(state, false);
  if (netEv && state.pvpMode === 'host') state.netEvents.push({ t:'propKill', id: prop.id });

  if (showFx) {
    spawnDust(state, prop.x, prop.y, netEv, 5, 5);
    sfxAt(state, prop.kind === 'tree' ? 'tree' : (prop.kind === 'rock' || String(prop.kind).startsWith('ruin') ? 'rock' : 'destroy'), prop.x, prop.y, netEv);
    if (creditOwner === 1 || creditOwner === 2) {
      let oy = 0;
      if (prop.lumber > 0) {
        state.lumber[creditOwner] += prop.lumber;
        addResText(state, prop.x, prop.y, `+${prop.lumber} Lumber`, '#a3e635', creditOwner, oy, netEv);
        oy += 14;
      }
      if (prop.stone > 0) {
        state.stone[creditOwner] += prop.stone;
        addResText(state, prop.x, prop.y, `+${prop.stone} Stone`, '#cbd5e1', creditOwner, oy, netEv);
        oy += 14;
      }
      if (prop.kind === 'tree' || prop.kind === 'rock') {
        const goldDrop = 10 + Math.floor(Math.random() * 6);
        state.gold[creditOwner] += goldDrop;
        addResText(state, prop.x, prop.y, `+${goldDrop} Gold`, '#f5c451', creditOwner, oy, netEv);
      }
    }
  }
  return prop;
}

const getUnitFaithMult = (state, attOwner, attUnit) =>
  (attUnit && (attOwner === 1 || attOwner === 2)) ? (1 + Math.max(0, state.faith?.[attOwner] || 0) * FAITH_DMG_PER) : 1;

const splashMult = d => d?.splashDmg == null ? 1 : d.splashDmg / (d.dmg || 15);

function applyPropDmg(state, prop, raw, ap, attOwner = 0, attUnit = null, data = null) {
  if (attUnit) attUnit.combatIdleT = 0;
  const bns = state.bonuses[attOwner] || { dmg:1, siege:1 };
  const tMult = (data && attUnit) ? getUnitTotemMult(data, state, attOwner, attUnit.unitId) : 1;
  let d = raw * bns.dmg * getUnitFaithMult(state, attOwner, attUnit) * tMult;
  if (!ap && prop.armor) d = Math.max(2, d - prop.armor);
  prop.hp -= d;
  if (attOwner === 1 || attOwner === 2) prop.lastHitOwner = attOwner;
  addDmgNum(state, prop, d, true);
  sfxAt(state, attUnit?.unitId === 'catapult' ? 'boom' : 'hit', prop.x, prop.y);
  if (prop.hp <= 0) killPropById(state, prop.id, prop.lastHitOwner || attOwner, true, true);
}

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

function distToBldg(b, x, y) {
  return Math.hypot(Math.max(0, Math.abs(x - b.x) - b.w * TILE / 2), Math.max(0, Math.abs(y - b.y) - b.h * TILE / 2));
}

function applyFreeze(u, dur) {
  if (u && u.hp > 0 && dur > 0) u.slowTimer = Math.max(u.slowTimer || 0, dur);
}

function applyLifelink(data, state, u, dealt) {
  const pct = unitDef(data, u)?.lifelink || 0;
  if (!pct || u.hp <= 0) return;
  const gain = Math.min(u.maxHp - u.hp, dealt * pct / 100);
  if (gain <= 0) return;
  u.hp += gain;
  if ((u._llAcc = (u._llAcc || 0) + gain) >= 3) { addHealNum(state, u, u._llAcc, false); u._llAcc = 0; }
}

const HIGH_PER = 0.10, HIGH_MAX = 3;
function highGround(data, state, ax, ay, t, isB) {
  if (!isB && unitDef(data, t)?.flying) return 1;
  const up = getHeight(state, Math.floor(ax / TILE), Math.floor(ay / TILE))
           - getHeight(state, Math.floor(t.x / TILE), Math.floor(t.y / TILE));
  return 1 + HIGH_PER * Math.max(0, Math.min(HIGH_MAX, up));
}

function applyDmg(data, state, t, raw, ap, isB, attOwner = 0, playSfx = true, attUnit = null, burnDps = 0, burnDur = 0) {
  if (attUnit) attUnit.combatIdleT = 0;
  if (!isB) t.combatIdleT = 0;
  const bns = state.bonuses[attOwner] || { dmg:1, siege:1 };
  const fMult = getUnitFaithMult(state, attOwner, attUnit);
  const tMult = attUnit ? getUnitTotemMult(data, state, attOwner, attUnit.unitId) : 1;
  let d;
  const tDef = isB ? getStructDef(data, t.cardId) : unitDef(data, t);
  if (isB) d = raw * bns.dmg * fMult * tMult * bns.siege;
  else { d = raw * bns.dmg * fMult * tMult; if (!ap) d = Math.max(2, d - t.armor); }
  if (!isB && tDef?.flying && attUnit && (data.UNITS[attUnit.unitId]?.range || 0) <= 40) d *= 0.5;
  const aDefCrit = attUnit && unitDef(data, attUnit);
  let crit = false;
  if (aDefCrit && Math.random() * 100 < (aDefCrit.critChance ?? 10)) {
    crit = true;
    d *= 1 + (aDefCrit.critDmg ?? 50) / 100;
  }
  if (attUnit && !aDefCrit?.flying) d *= highGround(data, state, attUnit.x, attUnit.y, t, isB);
  const hpBefore = Math.max(0, t.hp) + Math.max(0, t.oh || 0);
  dealRaw(t, d); addDmgNum(state, t, d, isB, true, crit);
  if (attUnit) applyLifelink(data, state, attUnit, Math.min(d, hpBefore));
  if (!isB) {
    if (attUnit && burnDps <= 0) { const aDef = unitDef(data, attUnit); if (aDef && aDef.burnDps > 0) { burnDps = aDef.burnDps; burnDur = aDef.burnDur || 4; } }
    if (burnDps > 0) applyBurn(state, t, burnDps, burnDur || 4, attOwner);
    if (attUnit) applyFreeze(t, unitDef(data, attUnit)?.freeze);
    if (attUnit && t.hp > 0 && (aDefCrit?.knockback || 0) > 0) {
      const kx = t.x - attUnit.x, ky = t.y - attUnit.y, kd = Math.hypot(kx, ky) || 1;
      const px = t.x, py = t.y, km = t.isBoss ? 0.35 : (tDef?.titan ? 0.5 : 1);
      t.x = Math.max(TILE, Math.min(state.ww - TILE, t.x + (kx / kd) * aDefCrit.knockback * km));
      t.y = Math.max(TILE, Math.min(state.wh - TILE, t.y + (ky / kd) * aDefCrit.knockback * km));
      clampGroundUnit(state, t, tDef || { r:9 }, px, py, unitRadius(data, t), (tDef?.titan || t.isBoss) ? 3 : 1);
    }
  }
  if (!isB && t.owner === 3 && !t.isWave) {
    if (attOwner === 1 || attOwner === 2) t.lastHitOwner = attOwner;
    if (attUnit) { if (t.unitId === 'deer') t.fleeTimer = 3.5; else t.aggroId = attUnit.id; }
  }
  if (isB && attUnit && state.bonuses[t.owner]?.thorns > 0 && (data.UNITS[attUnit.unitId]?.range || 0) <= 40) {
    const refl = d * state.bonuses[t.owner].thorns;
    dealRaw(attUnit, refl); addDmgNum(state, attUnit, refl, false);
  } else if (!isB && attUnit && (tDef?.thorns || 0) > 0 && (aDefCrit?.range || 0) <= 40) {
    const refl = d * (tDef.thorns / 100);
    dealRaw(attUnit, refl); addDmgNum(state, attUnit, refl, false);
  }
  const aDefS = attUnit && unitDef(data, attUnit);
  if (playSfx) sfxAt(state, aDefS?.titan || aDefS?.cls === 'siege' ? 'boom' : 'hit', t.x, t.y);
}

function triggerChainLightning(data, state, startTgt, isBStart, baseDmg, attOwner, chains = 2, range = 130, mult = 0.75, fx = null, attUnit = null) {
  if (!state.sh.cols || state.sh.dirty) buildSpatialGrid(state);
  const sh = state.sh, sc = getSC(state), hitIds = new Set([startTgt.id]);
  const shockWater = (src) => {
    if (!src || !src.inWater) return;
    const pool = sc.wetDirty ? state.units : sc.wetUnits;
    let bolts = 0;
    for (let wi = 0; wi < pool.length; wi++) {
      const e = pool[wi];
      if (!e || e.hp <= 0 || !foe(e.owner, attOwner) || (e.owner === 3 && !e.isWave) || !e.inWater || unitDef(data, e)?.flying || hitIds.has(e.id)) continue;
      hitIds.add(e.id);
      applyDmg(data, state, e, baseDmg * mult, true, false, attOwner, false, attUnit, fx?.burnDps || 0, fx?.burnDur || 0);
      applyFreeze(e, fx?.freeze);
      if (bolts++ < 10) addBolt(state, src.x, src.y, e.x, e.y, '#38bdf8');
      else addRing(state, e.x, e.y, 0.75, '#38bdf8', true, '#38bdf8', 0.22);
    }
  };
  if (!isBStart) shockWater(startTgt);
  let cur = startTgt, curDmg = baseDmg;
  const pad = range + 16;
  for (let step = 0; step < chains; step++) {
    curDmg *= mult;
    const cx0 = Math.max(0, ((cur.x - pad) / SH_CELL) | 0), cx1 = Math.min(sh.cols - 1, ((cur.x + pad) / SH_CELL) | 0);
    const cy0 = Math.max(0, ((cur.y - pad) / SH_CELL) | 0), cy1 = Math.min(sh.rows - 1, ((cur.y + pad) / SH_CELL) | 0);
    let next = null, bestD2 = range * range;
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      const bkt = sh.buckets[cy * sh.cols + cx];
      for (let bi = 0; bi < bkt.length; bi++) {
        const e = bkt[bi];
        if (!e || !foe(e.owner, attOwner) || (e.owner === 3 && !e.isWave) || e.hp <= 0 || hitIds.has(e.id)) continue;
        const dx = e.x - cur.x, dy = e.y - cur.y, d2 = dx * dx + dy * dy;
        if (d2 <= bestD2) { bestD2 = d2; next = e; }
      }
    }
    if (!next) break;
    hitIds.add(next.id);
    addBolt(state, cur.x, cur.y, next.x, next.y, '#67e8f9');
    applyDmg(data, state, next, curDmg, true, false, attOwner, false, attUnit, fx?.burnDps || 0, fx?.burnDur || 0);
    applyFreeze(next, fx?.freeze);
    shockWater(next);
    cur = next;
  }
}

export function applyCrater(data, state, wx, wy, rad, levels = 1, netEv = true, attOwner = 0, noHole = false) {
  const lv = Math.max(1, Math.round(levels || 1));
  if (netEv && state.pvpMode === 'host') state.netEvents.push({ t:'crater', x:Math.round(wx), y:Math.round(wy), r:Math.round(rad), lv, nh:noHole });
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
    if (noHole) {
      // unit craters stop at height 1 and never remove ground
      let dug = false;
      for (const [x, y] of pts) if (state.land[y]?.[x] && state.heights[y][x] > 1) { state.heights[y][x] = Math.max(1, state.heights[y][x] - lv); dug = true; }
      if (!dug) continue;
    } else if (maxZ - lv >= 2) {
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
  markTerrainDirty(state, false);

  if (state.pvpMode !== 'guest') {
    forEachUnitInRadius(state, wx, wy, rad + TILE * 2, u => {
      if (u.hp <= 0 || unitDef(data, u)?.flying) return;
      if (!state.land[Math.floor(u.y / TILE)]?.[Math.floor(u.x / TILE)]) {
        if (u.owner === 3 && (attOwner === 1 || attOwner === 2)) u.lastHitOwner = attOwner;
        u.hp = 0; addText(state, u.x, u.y, 'FELL!', '#fb7185');
      }
    });
  }
}

// a small splash is widened just enough to always reach one terrain block
function unitCrater(data, state, def, x, y, owner) {
  if (def?.crater > 0 && def.splash > 0) applyCrater(data, state, x, y, Math.max(def.splash, TILE * 1.5), def.crater, true, owner, true);
}

export function applyFlood(data, state, wx, wy, rad, netEv = true) {
  if (netEv && state.pvpMode === 'host') state.netEvents.push({ t:'flood', x:Math.round(wx), y:Math.round(wy), r:Math.round(rad) });
  const gx0 = Math.max(0, Math.floor((wx - rad) / TILE) & ~1), gx1 = Math.min(state.cols - 1, Math.ceil((wx + rad) / TILE) | 1);
  const gy0 = Math.max(0, Math.floor((wy - rad) / TILE) & ~1), gy1 = Math.min(state.rows - 1, Math.ceil((wy + rad) / TILE) | 1);
  let changed = false;
  for (let y = gy0; y <= gy1; y++) for (let x = gx0; x <= gx1; x++) {
    if (Math.hypot((x + 0.5) * TILE - wx, (y + 0.5) * TILE - wy) > rad) continue;
    if (!state.land[y]?.[x] || state.rocks[y][x] || isVein(state, x, y) || getBldgAt(state, x, y) || getTowerAt(state, x, y)) continue;
    state.water[y][x] = true; state.roads[y][x] = false;
    changed = true;
  }
  if (!changed) return;
  window.ART?.invalidateArea?.(gx0 - 2, gy0 - 2, gx1 + 2, gy1 + 2);
  markTerrainDirty(state, false);
  getSC(state).wetDirty = true;
  forEachUnitInRadius(state, wx, wy, rad + TILE * 2, u => {
    if (!unitDef(data, u)?.flying) u.inWater = isWater(state, Math.floor(u.x / TILE), Math.floor(u.y / TILE));
  });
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
  markTerrainDirty(state, false);
}

export const RIPPLE_INT = 0.5;
function rippleHit(data, state, r) {
  const c = data.CARDS[r.id], { x, y, rad, owner, dmg } = r;
  r.left--;
  const tgt = c.spawnDmgTarget || 'all';
  const col = c.freeze ? '#67e8f9' : (c.burnDps ? '#fb923c' : '#fb7185');
  if (c.arrows) { addArrows(state, x, y, rad); sfxAt(state, 'bow', x, y); }
  else { if (!r.boom) addRing(state, x, y, rad / TILE, col, true, col, 0.32); sfxAt(state, c.freeze ? 'frost' : 'boom', x, y); }
  if (c.pelt) addPelt(state, x, y, rad, c.pelt);
  if (tgt !== 'buildings') forEachUnitInRadius(state, x, y, rad, u => {
    if (!foe(u.owner, owner)) return;
    applyDmg(data, state, u, dmg, true, false, owner, false);
    if (c.freeze) u.slowTimer = Math.max(u.slowTimer, c.freeze);
    if (c.burnDps > 0) applyBurn(state, u, c.burnDps, c.burnDur || 4, owner);
  });
  if (tgt !== 'units') for (const b of state.buildings) if (foe(b.owner, owner) && distToBldg(b, x, y) <= rad) applyDmg(data, state, b, dmg * (tgt === 'buildings' ? 1 : 0.5), true, true, owner, false);
  if (tgt === 'all') for (let pi = state.props.length - 1; pi >= 0; pi--) {
    const pr = state.props[pi];
    if (Math.hypot(pr.x - x, pr.y - y) <= rad) applyPropDmg(state, pr, dmg * 0.65, true, owner, null, data);
  }
}
function stepRipples(data, state, dt) {
  for (const r of state.ripples || []) if ((r.t += dt) >= RIPPLE_INT && data.CARDS[r.id]) { r.t -= RIPPLE_INT; rippleHit(data, state, r); }
  if (state.ripples) state.ripples = state.ripples.filter(r => r.left > 0);
}

export function bldgRates(data, state, b, c = getStructDef(data, b.cardId)) {
  const ver = state.bldgVer || 0;
  let rec = B_RATES.get(b);
  if (rec && rec.ver === ver) return rec.r;
  const eco = c.bType === 'econ' ? 1 : 0;
  const wm = adjBldgs(state, b, o => (getStructDef(data, o.cardId)?.adjGold || 0) > 0);
  const m = 1 + wm.reduce((sum, w) => sum + getStructDef(data, w.cardId).adjGold, 0);
  const veinMult = ((c.veinHalf || b.cardId === 'mine') && !mineOnVein(state, b)) ? 0.5 : 1.0;
  const k = m * (!state.pvpMode && b.owner === 2 ? AI_PROFILES[state.diff].econMult : 1);
  const shRate = {};
  for (let i = 0; i < SHARDS.length; i++) {
    const t = SHARDS[i];
    shRate[t] = (c[`${t}shardIncome`] || 0) * k;
  }
  const r = {
    gBase: eco * (c.income || 0) * veinMult * k, wBase: eco * (c.wheatIncome || 0) * k, sBase: eco * (c.stoneIncome || 0) * k,
    fBase: (c.foodIncome || 0) * k, mBase: (c.gemIncome || 0) * k, faBase: (c.faithIncome || 0) * k,
    slBase: (c.steelIncome || 0) * k, lbBase: (c.lumberIncome || 0) * k,
    shRate
  };
  B_RATES.set(b, { ver, r });
  return r;
}

export const SHARD_COST = 10, GEM_STACK = 1, GEM_STACKS = 7;
function addGem(state, owner, type) {
  const stacks = state.gems[owner];
  const open = stacks.find(s => s.t === type && s.n < GEM_STACK);
  if (open) open.n++;
  else if (stacks.length < GEM_STACKS) stacks.push({ t: type, n: 1 });
  else return false;
  return true;
}
function stepShards(state, inc, dt) {
  state.gems ||= { 1: [], 2: [] };
  for (const t of SHARDS) {
    const key = `${t}shard`, have = (state[key] ||= { 1: 0, 2: 0 });
    state[`${key}Inc`] = inc[t];
    for (const ow of [1, 2]) {
      have[ow] += inc[t][ow] * dt;
      while (have[ow] >= SHARD_COST && addGem(state, ow, t)) have[ow] -= SHARD_COST;
    }
  }
}
export function moveGem(state, owner, from, to) {
  const list = state.gems?.[owner] || [];
  if (from === to || !list[from] || to < 0 || to >= list.length) return false;
  list.splice(to, 0, ...list.splice(from, 1));
  return true;
}
export function castGem(data, state, ui, owner, type, wx, wy, idx = -1) {
  const stacks = state.gems?.[owner] || [], cardId = data.GEM_CARDS[type];
  let i = stacks[idx]?.t === type ? idx : stacks.length - 1;
  while (i >= 0 && stacks[i].t !== type) i--;
  if (i < 0 || !cardId || !deployCard(data, state, ui, owner, cardId, wx, wy)) return false;
  if (--stacks[i].n <= 0) stacks.splice(i, 1);
  return true;
}

// A full gem row overflows: the leftmost gem floats free, then casts itself at the
// highest-HP enemy in its owner's view. The waiting gem takes a slot straight away.
const GEM_FLOAT = 1; // seconds

function viewedTarget(state, owner) {
  const view = owner === state.myId ? state.view : state.views?.[owner];
  if (!view) return null;
  let best = null, bestHp = 0;
  for (const u of state.units) {
    if (u.hp <= 0 || u.landed === false || !foe(u.owner, owner) || (u.owner === 3 && !u.isWave)) continue; // wildlife is left alone
    const hp = u.hp + (u.oh || 0);
    if (hp <= bestHp) continue;
    const gx = u.x / TILE, gy = u.y / TILE, p = isoPos(gx, gy, getHeight(state, Math.floor(gx), Math.floor(gy)));
    if (p.x >= view.x && p.x <= view.x + view.w && p.y >= view.y && p.y <= view.y + view.h) { best = u; bestHp = hp; }
  }
  return best;
}

function stepOverflow(data, state, ui, dt) {
  state.gemFloat ||= { 1: null, 2: null };
  // people only: the AI has no screen to aim from
  for (const ow of state.pvpMode === 'host' ? [1, 2] : [state.myId]) {
    const stacks = state.gems[ow], float = state.gemFloat[ow];
    if (float) {
      // with no target in view (or in peace mode) it keeps floating until there is one
      if ((float.age += dt) < GEM_FLOAT || state.peaceful[ow]) continue;
      const tgt = viewedTarget(state, ow);
      if (tgt && deployCard(data, state, ui, ow, data.GEM_CARDS[float.t], tgt.x, tgt.y)) state.gemFloat[ow] = null;
      continue;
    }
    // one floater at a time; never pull gems out from under a drag
    if (stacks.length < GEM_STACKS || (ow === state.myId && state.gemDrag) || !data.GEM_CARDS[stacks[0].t]) continue;
    const next = SHARDS.filter(t => state[`${t}shard`][ow] >= SHARD_COST)
      .sort((a, b) => state[`${b}shard`][ow] - state[`${a}shard`][ow])[0];
    if (!next) continue;
    state.gemFloat[ow] = { t: stacks.shift().t, age: 0, id: state.nextId++ };
    addGem(state, ow, next);
    state[`${next}shard`][ow] -= SHARD_COST;
  }
}

function cardForBuilding(data, b) {
  const builds = id => data.CARDS[id]?.kind === 'building' && (data.CARDS[id].structure || id) === b.cardId;
  return [b.graveCard?.cardId, b.cardId].find(builds) || Object.keys(data.CARDS).find(builds) || null;
}

function castSpellEffects(data, state, ui, owner, cardId, c, wx, wy, copyId = null) {
  const cb = c.kind === 'spell' ? getCardBuffs(data, state, owner, cardId) : { dmg:0, rad:0 };
  const effs = parseSpellEffects(c);
  const rad = Math.min(260, (c.spawnDmgRad || c.radius || 90) + cb.rad);
  const hasDmgNum = c.spawnDmg > 0 || c.dmg > 0;
  const hurts = (c.kind === 'spell' ? effs.has('damage') : (effs.has('damage') && (hasDmgNum || !!c.spellEffect))) || hasScaleDmg(effs) || (c.spawnDmg > 0);
  const dmgVal = c.spawnDmg !== undefined ? c.spawnDmg : c.dmg;
  const boom = !!c.boom;
  const isGemBeam = String(cardId).split('#')[0].toLowerCase() === 'gembeam';
  if (isGemBeam) {
    const tgtMode = c.spawnDmgTarget || 'all';
    let unitTgt = null, bestHp = -1, bestD2 = Infinity;
    if (tgtMode !== 'buildings') {
      forEachUnitInRadius(state, wx, wy, rad, u => {
        if (!foe(u.owner, owner) || (u.owner === 3 && !u.isWave)) return;
        const ehp = u.hp + (u.oh || 0);
        const dx = u.x - wx, dy = u.y - wy, d2 = dx * dx + dy * dy;
        if (ehp > bestHp + 0.01 || (Math.abs(ehp - bestHp) <= 0.01 && d2 < bestD2)) {
          unitTgt = u; bestHp = ehp; bestD2 = d2;
        }
      });
    }
    let bldgTgt = null, bestBHp = -1, bestBD = Infinity;
    if (!unitTgt && tgtMode !== 'units') {
      for (const b of state.buildings) {
        if (!foe(b.owner, owner)) continue;
        const d = distToBldg(b, wx, wy);
        if (d > rad) continue;
        const ehp = b.hp + (b.oh || 0);
        if (ehp > bestBHp + 0.01 || (Math.abs(ehp - bestBHp) <= 0.01 && d < bestBD)) {
          bldgTgt = b; bestBHp = ehp; bestBD = d;
        }
      }
    }
    const tgt = unitTgt || bldgTgt;
    const tx = tgt ? tgt.x : wx, ty = tgt ? tgt.y : wy;
    const base = (dmgVal !== undefined ? dmgVal : 80) + getScaleDmg(state, owner, effs);
    const dmg = base + cb.dmg;
    addLaser(state, tx, ty, '#a855f7', '#f5d0fe', 0.45);
    addRing(state, tx, ty, 1.35, '#c084fc', true, 'rgba(168,85,247,0.45)', 0.35);
    sfxAt(state, 'boom', tx, ty);
    if (unitTgt) {
      applyDmg(data, state, unitTgt, dmg, true, false, owner, false, null, c.burnDps || 0, c.burnDur || 0);
      if (c.freeze) unitTgt.slowTimer = Math.max(unitTgt.slowTimer, c.freeze);
    } else if (bldgTgt) {
      applyDmg(data, state, bldgTgt, dmg * (tgtMode === 'buildings' ? 1 : 0.5), true, true, owner, false);
    }
  }
  if (!isGemBeam && boom) {
    const col = c.boomColor || (c.freeze || effs.has('freeze') ? '#67e8f9' : c.burnDps || effs.has('burn') ? '#fb923c' : effs.has('faithdmg') ? '#fef08a' : hurts ? '#fb7185'
      : effs.has('crater') ? '#d97706' : effs.has('lightning') ? '#67e8f9' : effs.has('raise') ? '#a3e635' : effs.has('flood') ? '#3b82f6' : effs.has('convert') ? '#c084fc' : '#fb923c');
    addExplosion(state, wx, wy, rad / TILE * (c.boomSize ?? 1), col, c.boomShake ?? null, owner);
  }
  if (!isGemBeam && hurts) {
    const n = Math.max(1, c.ripples || 1);
    const base = (dmgVal !== undefined ? dmgVal : (c.kind === 'unit' ? 0 : 80)) + getScaleDmg(state, owner, effs);
    const r = { id: cardId, x: wx, y: wy, rad, dmg: base + cb.dmg, owner, left: n, t: 0, boom };
    rippleHit(data, state, r);
    if (r.left > 0) (state.ripples ||= []).push(r);
  }
  const noTerra = owner === 2 && !state.pvpMode && state.diff === 'chill';
  if (effs.has('crater') && !noTerra) {
    const lv = effs.get('crater') ?? c.craterVal ?? c.levels ?? 1;
    if (!hurts) { if (!boom) addRing(state, wx, wy, rad / TILE, '#d97706', true, '#78350f', 0.35); sfxAt(state, 'boom', wx, wy); }
    applyCrater(data, state, wx, wy, rad, lv, true, owner);
  }
  if (effs.has('raise') && !noTerra) {
    const lv = effs.get('raise') ?? c.raiseVal ?? c.levels ?? 1;
    if (!boom) addRing(state, wx, wy, rad / TILE, '#a3e635', true, '#4ade80', 0.35); sfxAt(state, 'place', wx, wy);
    applyRaise(state, wx, wy, rad, lv, true);
  }
  if (effs.has('flood') && !noTerra) {
    if (!boom) addRing(state, wx, wy, rad / TILE, '#3b82f6', true, '#1d4ed8', 0.35); sfxAt(state, 'frost', wx, wy);
    applyFlood(data, state, wx, wy, rad, true);
  }
  if (effs.has('lightning')) {
    const tgt = findNearestEnemyUnit(state, wx, wy, rad, owner, true);
    if (!boom) addRing(state, wx, wy, rad / TILE, '#67e8f9'); sfxAt(state, 'frost', wx, wy);
    const dmg = (dmgVal !== undefined ? dmgVal : 70) + cb.dmg;
    if (tgt) {
      addBolt(state, wx, wy, tgt.x, tgt.y, '#67e8f9');
      applyDmg(data, state, tgt, dmg, true, false, owner, false);
      triggerChainLightning(data, state, tgt, false, dmg, owner, c.chain || 2, c.chainRange || 130, c.chainMult || 0.75, {});
    } else if (isWater(state, Math.floor(wx / TILE), Math.floor(wy / TILE))) {
      triggerChainLightning(data, state, { id:-1, x:wx, y:wy, inWater:true }, false, dmg, owner, 0, c.chainRange || 130, c.chainMult || 0.75, {});
    }
  }
  if (!isGemBeam && (effs.has('freeze') || (c.kind === 'unit' && c.freeze > 0)) && !hurts) {
    if (!boom) addRing(state, wx, wy, rad / TILE, '#67e8f9', true, '#67e8f9', 0.30); sfxAt(state, 'frost', wx, wy);
    forEachUnitInRadius(state, wx, wy, rad, u => { if (foe(u.owner, owner)) u.slowTimer = Math.max(u.slowTimer, c.freeze || c.dur || 4); });
  }
  if (!isGemBeam && (effs.has('burn') || (c.kind === 'unit' && c.burnDps > 0)) && !(hurts && c.burnDps > 0)) {
    if (!hurts) { if (!boom) addRing(state, wx, wy, rad / TILE, '#fb923c', true, '#fb923c', 0.28); sfxAt(state, 'boom', wx, wy); }
    forEachUnitInRadius(state, wx, wy, rad, u => { if (foe(u.owner, owner)) applyBurn(state, u, (c.burnDps || 12), c.burnDur || c.dur || 5, owner); });
  }
  if (effs.has('transform') && c.transform) {
    if (!boom) addRing(state, wx, wy, rad / TILE, '#4ade80'); sfxAt(state, 'levelup', wx, wy);
    forEachUnitInRadius(state, wx, wy, rad, u => { transformUnit(data, state, u, c.transform); });
  }
  if (effs.has('convert')) {
    if (!boom) addRing(state, wx, wy, rad / TILE, '#c084fc'); sfxAt(state, 'levelup', wx, wy);
    let cnt = 0;
    forEachUnitInRadius(state, wx, wy, rad, u => {
      if (!foe(u.owner, owner)) return;
      if (state.gameMode === 'defense' && u.isWave && !u.isBoss) {
        u.owner = owner; u.isWave = false; u.retreating = false; u.charmTimer = 0; u.charmOrigOwner = 0;
      } else {
        if (!(u.charmTimer > 0)) u.charmOrigOwner = u.owner;
        u.owner = owner; u.charmTimer = c.dur ? c.dur : (u.isBoss ? 9 : 0);
      }
      u.order = null; u.aggroId = null; u.targetPropId = null; u.stallT = 0; u.facing = owner === 1 ? 1 : -1;
      state.selectedUnits.delete(u.id); cnt++;
    });
    if (cnt > 0) addText(state, wx, wy, `CONVERTED ${cnt}!`, '#c084fc');
  }
  if (effs.has('buff') || effs.has('chrono')) {
    addRing(state, wx, wy, rad / TILE, effs.has('chrono') ? '#c4b5fd' : '#f5c451'); sfxAt(state, 'levelup', wx, wy);
    forEachUnitInRadius(state, wx, wy, rad, u => { if (u.owner === owner) u.bannerTimer = Math.max(u.bannerTimer, c.dur || 8); });
    if (effs.has('chrono')) for (const b of state.buildings) if (b.owner === owner) {
      const sd = getStructDef(data, b.cardId);
      if (sd?.bType === 'barracks') {
        const iv = sd.interval || 8, prevT = b.timer;
        b.timer = iv;
        const chgPct = Math.round(((b.timer - prevT) / iv) * 100);
        if (chgPct > 0) addResText(state, b.x, b.y, `+${chgPct} Charge`, '#c4b5fd', b.owner, 0);
      }
    }
  }
  if (effs.has('repair')) {
    addRing(state, wx, wy, rad / TILE, '#4ade80'); sfxAt(state, 'heal', wx, wy);
    for (const b of state.buildings) if (b.owner === owner && Math.hypot(b.x - wx, b.y - wy) <= rad) {
      const before = b.hp;
      b.hp = Math.min(b.maxHp, b.hp + (c.heal || 150));
      const healed = b.hp - before;
      if (healed >= 1) addHealNum(state, b, healed, true);
    }
  }
  if (effs.has('gain')) {
    let oy = 0;
    for (const [res, amt] of Object.entries(c.gain || {})) {
      state[res][owner] = Math.max(0, (state[res][owner] || 0) + amt);
      if (res === 'faith') state.faith[owner] = Math.min(FAITH_MAX, state.faith[owner]);
      addResText(state, wx, wy, `${amt > 0 ? '+' : ''}${amt} ${RES_INFO[res][0]}`, RES_INFO[res][1], owner, oy);
      oy += 14;
    }
    sfxAt(state, 'levelup', wx, wy);
  }
  if (copyId) {
    giveCardToHand(data, state, ui, owner, copyId);
    addRing(state, wx, wy, 1.8, '#67e8f9'); addText(state, wx, wy, `+1 ${data.CARDS[copyId].name}`, '#67e8f9'); sfxAt(state, 'levelup', wx, wy);
  }
  if (effs.has('draw')) {
    const cnt = Math.max(1, Math.floor(effs.get('draw') ?? c.drawCount ?? 2));
    addRing(state, wx, wy, 1.4, '#4ade80'); addText(state, wx, wy, `+${cnt} CARDS!`, '#4ade80'); sfxAt(state, 'levelup', wx, wy);
    for (let i = 0; i < cnt; i++) drawCardToHand(data, state, ui, owner, true, true, false, true);
  }
  if (c.kind === 'spell' && (effs.has('spawn') || effs.has('summon')) && c.unit && data.UNITS[c.unit]) {
    const uDef = data.UNITS[c.unit];
    const spot = uDef.flying ? { x: wx, y: wy } : findOpenSpot(state, wx, wy);
    if (spot) {
      const sCnt = Math.max(1, Math.floor(effs.get('spawn') ?? effs.get('summon') ?? c.count ?? 1));
      for (let i = 0; i < sCnt; i++) spawnUnit(data, state, owner, c.unit, spot.x, spot.y, { dmgMult:1, armor:0 }, null, true);
      if (!boom) addRing(state, spot.x, spot.y, 1.8, c.rare ? '#f5c451' : (c.titan ? '#c4b5fd' : '#67e8f9'));
      if (!hurts) sfxAt(state, c.titan ? 'levelup' : 'spawn', spot.x, spot.y);
    }
  }
}

export function deployCard(data, state, ui, owner, cardId, wx, wy, exactGx = null, exactGy = null, rot = 0, graveOwner = 0) {
  const c = data.CARDS[cardId]; if (!c) return false;
  if (c.kind === 'building') {
    const sId = c.structure || cardId, sc = getStructDef(data, sId) || c;
    const bw = (rot ? sc.h : sc.w) || 2, bh = (rot ? sc.w : sc.h) || 2;
    const gx = exactGx !== null ? exactGx : Math.floor(wx / TILE - (bw - 1) / 2);
    const gy = exactGy !== null ? exactGy : Math.floor(wy / TILE - (bh - 1) / 2);
    const gc = (graveOwner && !c.exhaust) ? { owner: graveOwner, cardId } : null;
    return placeBuilding(data, state, owner, sId, gx, gy, false, rot, gc);
  }
  if (c.kind === 'unit') {
    if (!data.UNITS[c.unit]) return false;
    let sx = wx, sy = wy;
    if (!data.UNITS[c.unit].flying) { const open = findOpenSpot(state, wx, wy); if (!open) return false; sx = open.x; sy = open.y; }
    let tracked = null;
    for (let i = 0; i < (c.count || 1); i++) {
      const u = spawnUnit(data, state, owner, c.unit, sx, sy, { dmgMult:1, armor:0 }, null, true);
      if (u && !tracked) tracked = u;
    }
    if (tracked && graveOwner) onDeploy(data, state, owner, cardId, tracked);
    if (tracked && graveOwner && !c.exhaust) tracked.graveCard = { owner: graveOwner, cardId };
    if (c.spawnDmg > 0 || c.dmg > 0 || c.spellEffect || c.burnDps > 0 || c.freeze > 0 || c.boom) {
      castSpellEffects(data, state, ui, owner, cardId, c, sx, sy);
    } else {
      addRing(state, sx, sy, 1.8, c.rare ? '#f5c451' : (c.titan ? '#c4b5fd' : '#67e8f9'));
      sfxAt(state, c.titan ? 'levelup' : 'spawn', sx, sy);
    }
    return true;
  }
  if (c.kind === 'spell') {
    const effs = parseSpellEffects(c);
    let copyId = null;
    if (effs.has('copy')) {
      const b = getBldgAt(state, Math.floor(wx / TILE), Math.floor(wy / TILE));
      copyId = b && b.owner === owner ? cardForBuilding(data, b) : null;
      if (!copyId) return false;
    }
    const onlySpawn = effs.size === 1 && (effs.has('spawn') || effs.has('summon')) && !(c.spawnDmg > 0) && !(c.boom);
    if (onlySpawn && (!c.unit || !data.UNITS[c.unit] || (!data.UNITS[c.unit].flying && !findOpenSpot(state, wx, wy)))) return false;
    castSpellEffects(data, state, ui, owner, cardId, c, wx, wy, copyId);
    return true;
  }
  return false;
}

export function playHandCard(data, state, ui, owner, idx, wx, wy, exactGx = null, exactGy = null, rot = 0) {
  const ps = state.p[owner];
  if (!ps || idx < 0 || idx >= ps.hand.length) return false;
  const wasLeft = idx < (ps.hl || 0), playedId = removeFromHand(ps, idx);
  if (deployCard(data, state, ui, owner, playedId, wx, wy, exactGx, exactGy, rot, owner)) {
    const c = data.CARDS[playedId];
    if (c?.exhaust) addText(state, wx, wy + 18, 'EXHAUSTED', '#fb923c');
    else if (c?.kind !== 'unit' && c?.kind !== 'building') ps.discardPile.push(playedId);
    if (owner === state.myId) ui.onHudDirty?.();
    return true;
  }
  ps.hand.splice(idx, 0, playedId); if (wasLeft) ps.hl++;
  return false;
}

function clampGroundUnit(state, u, def, prevX = u.x, prevY = u.y, radOverride = null, maxStep = 1) {
  if (def.flying) return;
  const r = Math.min(radOverride ?? def.r, TILE / 2 - 1);
  const pgx = Math.floor(prevX / TILE), pgy = Math.floor(prevY / TILE);
  const gx0 = Math.floor(u.x / TILE), gy0 = Math.floor(u.y / TILE);
  const cliff = (nx, ny) => isBlocked(state, nx, ny) || (!isBlocked(state, pgx, pgy) && Math.abs(getHeight(state, nx, ny) - getHeight(state, pgx, pgy)) > maxStep);
  if (cliff(gx0, gy0)) {
    if (!cliff(gx0, pgy)) u.y = prevY;
    else if (!cliff(pgx, gy0)) u.x = prevX;
    else if (!cliff(pgx, pgy)) { u.x = prevX; u.y = prevY; }
    else { const open = findOpenSpot(state, u.x, u.y); if (open) { u.x = open.x; u.y = open.y; } }
  }
  const gx = Math.floor(u.x / TILE), gy = Math.floor(u.y / TILE), ch = getHeight(state, gx, gy);
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
    const rx = gx + ox, ry = gy + oy;
    if (isBlocked(state, rx, ry) || Math.abs(getHeight(state, rx, ry) - ch) > maxStep) {
      const cx = Math.max(rx * TILE, Math.min(u.x, (rx + 1) * TILE));
      const cy = Math.max(ry * TILE, Math.min(u.y, (ry + 1) * TILE));
      const dx = u.x - cx, dy = u.y - cy, d = Math.hypot(dx, dy);
      if (d < r && d > 0.001) { u.x += (dx / d) * (r - d); u.y += (dy / d) * (r - d); }
    }
  }
}

function aiTryPlayCard(data, state, ui, cardId, prof) {
  const c = data.CARDS[cardId], aiB = state.buildings.filter(b => b.owner === 2);
  if (!c || !aiB.length) return false;
  const minX = Math.round(state.cols * prof.minXFrac);
  if (c.kind === 'building') {
    const sId = c.structure || cardId, sc = getStructDef(data, sId) || c;
    const gc = !c.exhaust ? { owner: 2, cardId } : null;
    if (sc.veinHalf || sId === 'mine') {
      const veins = state.veins.filter(v => v.gx >= minX && canPlace(data, state, 2, sId, v.gx, v.gy).ok);
      if (veins.length) { const v = veins[Math.floor(Math.random() * veins.length)]; return placeBuilding(data, state, 2, sId, v.gx, v.gy, false, 0, gc); }
    }
    const anchors = [...aiB];
    if (state.diff !== 'chill') {
      const openT = state.mapTowers.filter(mt => !mt.p2 && mt.gx >= minX);
      if (openT.length && Math.random() < 0.45) anchors.unshift(openT[Math.floor(Math.random() * openT.length)]);
    }
    for (let i = 0; i < 28; i++) {
      const anc = anchors[Math.floor(Math.random() * anchors.length)];
      const gx = anc.gx + Math.floor(Math.random() * 16) - 8, gy = anc.gy + Math.floor(Math.random() * 16) - 8;
      if (gx >= minX && canPlace(data, state, 2, sId, gx, gy).ok) return placeBuilding(data, state, 2, sId, gx, gy, false, 0, gc);
    }
    return false;
  }
  if (c.kind === 'unit') {
    const front = aiB.reduce((a, b) => a.gx < b.gx ? a : b);
    const threat = state.units.find(u => u.owner === 1 && u.x > front.x - 280);
    if (threat) return deployCard(data, state, ui, 2, cardId, Math.min(state.ww - TILE * 8, threat.x + 80), threat.y, null, null, 0, 2);
    const laneY = [0.21, 0.50, 0.79][Math.floor(Math.random() * 3)] * state.rows * TILE;
    return deployCard(data, state, ui, 2, cardId, Math.max(front.x - 140, minX * TILE), laneY + (Math.random() - 0.5) * 40, null, null, 0, 2);
  }
  if (c.kind === 'spell') {
    const effs = parseSpellEffects(c);
    if (state.diff === 'chill' && !state.pvpMode && [...effs.keys()].every(k => k === 'crater' || k === 'raise' || k === 'flood')) return false;
    if (hasScaleDmg(effs) && !effs.has('damage') && !(c.spawnDmg > 0) && getScaleDmg(state, 2, effs) < 1) return false;
    if (effs.has('damage') || c.spawnDmg > 0 || hasScaleDmg(effs) || effs.has('burn') || effs.has('convert') || effs.has('freeze') || effs.has('lightning') || effs.has('crater') || effs.has('flood') || effs.has('transform')) {
      const pu = state.units.filter(u => u.owner === 1);
      const bOnly = c.spawnDmgTarget === 'buildings';
      const tgt = !bOnly && pu.length ? pu[Math.floor(Math.random() * pu.length)] : (effs.has('damage') || c.spawnDmg > 0 || hasScaleDmg(effs) ? state.buildings.find(b => b.owner === 1) : null);
      return tgt ? deployCard(data, state, ui, 2, cardId, tgt.x, tgt.y) : false;
    }
    if (effs.has('spawn') || effs.has('summon')) {
      const front = aiB.reduce((a, b) => a.gx < b.gx ? a : b);
      return deployCard(data, state, ui, 2, cardId, Math.max(front.x - 140, minX * TILE), front.y);
    }
    if (effs.has('raise')) {
      const au = state.units.find(u => u.owner === 2 && !isWorker(data, state, u));
      return deployCard(data, state, ui, 2, cardId, au ? au.x - 40 : aiB[0].x - 60, au ? au.y : aiB[0].y);
    }
    if (effs.has('buff') || effs.has('chrono')) { const au = state.units.find(u => u.owner === 2 && !isWorker(data, state, u)); return au ? deployCard(data, state, ui, 2, cardId, au.x, au.y) : false; }
    if (effs.has('copy')) { const b = aiB.find(x => cardForBuilding(data, x)); return b ? deployCard(data, state, ui, 2, cardId, b.x, b.y) : false; }
    if (effs.has('repair')) { const h = aiB.find(b => b.hp < b.maxHp * 0.85); return h ? deployCard(data, state, ui, 2, cardId, h.x, h.y) : false; }
    if (effs.has('draw') || effs.has('gain')) return deployCard(data, state, ui, 2, cardId, aiB[0].x, aiB[0].y);
  }
  return false;
}

const GEM_CHARGE = 0.01, GEM_CAP = 0.75;
function applyGems(state, ow, interval) {
  const ps = state.p[ow], room = GEM_CAP - ps.drawTimer / interval;
  const used = Math.min(state.gem[ow], room / GEM_CHARGE);
  if (used <= 0) return;
  state.gem[ow] -= used;
  ps.gemsUsed = (ps.gemsUsed || 0) + used;
  ps.drawTimer += used * GEM_CHARGE * interval;
}

// with nothing left to draw, the meter waits at 99% and no gems are spent
function stepDraw(data, state, ui, ow, interval, step, animate) {
  const ps = state.p[ow];
  if (!ps.drawPile.length && !ps.discardPile.length) {
    ps.drawTimer = Math.min(interval * 0.99, ps.drawTimer + step);
    return;
  }
  if (!ps.gemsChecked) { applyGems(state, ow, interval); ps.gemsChecked = true; }
  if ((ps.drawTimer += step) >= interval) { ps.drawTimer -= interval; ps.gemsChecked = false; drawCardToHand(data, state, ui, ow, animate, false, true); }
}

// with a full hand, each filled meter banks Prisms instead of drawing. Nothing is spent here:
// Prisms are only consumed by stepDraw, once the hand has room again
const BANK_GEMS = 10;
function bankDraw(state, ow, interval, step) {
  const ps = state.p[ow];
  if ((ps.drawTimer += step) < interval) return;
  ps.drawTimer -= interval; ps.gemsChecked = false;
  state.gem[ow] += BANK_GEMS;
  ps.gemsBanked = (ps.gemsBanked || 0) + BANK_GEMS;
}

// units get the same Gold bonus and AI economy multiplier as structures
export function unitGainMult(state, owner, res) {
  const ai = !state.pvpMode && owner === 2 ? AI_PROFILES[state.diff].econMult : 1;
  return ai * (res === 'gold' ? state.bonuses[owner]?.gold || 1 : 1);
}

const APPLE_HP = 20;
function eatApples(data, state) {
  for (const u of state.units) {
    if ((u.owner !== 1 && u.owner !== 2) || u.hp <= 0 || u.hp >= u.maxHp || unitDef(data, u)?.vehicle) continue;
    const used = Math.min(4, Math.floor(state.food[u.owner]), Math.ceil((u.maxHp - u.hp) / APPLE_HP));
    if (used < 1) continue;
    const gain = Math.min(u.maxHp - u.hp, used * APPLE_HP);
    state.food[u.owner] -= used; u.hp += gain;
    addHealNum(state, u, gain, false);
  }
}

const AI_REBUILD_DELAY = 30;
function aiRebuild(data, state, dt) {
  if ((state.aiRebuildTimer = (state.aiRebuildTimer ?? AI_REBUILD_DELAY) - dt) > 0) return;
  const pick = (pref, bType) => data.STRUCTURES[pref] ? pref : Object.keys(data.STRUCTURES).find(k => data.STRUCTURES[k].bType === bType);
  const barracks = pick('barracks', 'barracks') || Object.keys(data.STRUCTURES)[0], farm = pick('farm', 'econ');
  const spots = [state.p2Start, ...[0.5, 0.2, 0.8].map(f => ({ gx: state.cols - 45, gy: Math.floor(state.rows * f) }))];
  for (const s of spots) {
    if (!placeNear(data, state, 2, barracks, s.gx, s.gy)) continue;
    const b = state.buildings[state.buildings.length - 1];
    if (farm) placeNear(data, state, 2, farm, b.gx + 5, b.gy - 8);
    addRing(state, b.x, b.y, 4, '#fb7185');
    return;
  }
  state.aiRebuildTimer = 5;
}

function updateAI(data, state, ui, dt) {
  const prof = AI_PROFILES[state.diff], aiB = state.buildings.filter(b => b.owner === 2), ps = state.p[2];
  if (!aiB.length) {
    if (state.diff === 'chill') aiRebuild(data, state, dt);
    return;
  }
  state.aiRebuildTimer = AI_REBUILD_DELAY;
  const aiSlow = Math.max(0.25, state.drawMult?.[2] ?? 1);
  if (ps.hand.length < SOFT_HAND) stepDraw(data, state, ui, 2, prof.drawInt, dt * aiSlow, false);
  else ps.drawTimer = Math.min(prof.drawInt * 0.99, ps.drawTimer + dt * aiSlow);
  if ((state.aiPlayTimer -= dt) <= 0 && ps.hand.length > 0) {
    state.aiPlayTimer = prof.playInt * (0.8 + Math.random() * 0.4);
    let played = false;
    for (let i = 0; i < ps.hand.length; i++) if (aiTryPlayCard(data, state, ui, ps.hand[i], prof)) {
      const id = removeFromHand(ps, i);
      const c = data.CARDS[id];
      if (!c?.exhaust && c?.kind !== 'unit' && c?.kind !== 'building') ps.discardPile.push(id);
      played = true; break;
    }
    if (!played) ps.discardPile.push(removeFromHand(ps, 0));
  }
  if ((state.aiShopTimer -= dt) <= 0) {
    state.aiShopTimer = prof.shopInt * (0.8 + Math.random() * 0.4);
    const aff = ps.shop.map((id, idx) => ({ id, idx })).filter(x => x.id && data.CARDS[x.id] && state.gold[2] >= shopPrice(data, ps, x.idx) && (state.time >= 60 || data.CARDS[x.id].kind !== 'unit'));
    if (aff.length) {
      const pick = aff[Math.floor(Math.random() * aff.length)];
      buyShopCard(data, state, ui, 2, pick.idx);
    } else if (ps.shop.every(x => !x) || state.gold[2] >= getRerollCost(ps) + 90) {
      rerollShopCards(data, state, ui, 2);
    }
  }
}

// ---- Detours: units heading straight for something look for a way round cliffs ----
const PATH_INTERVAL = 1, PATH_MAX_NODES = 4500;
let nextSearch = 0, recent = [], recentFor = null;

function routeFor(state, ux, uy, gx, gy, maxStep) {
  if (recentFor !== state) { recentFor = state; recent = []; nextSearch = 0; }
  recent = recent.filter(r => state.time - r.at < 5);
  const near = recent.find(r => r.maxStep === maxStep && Math.abs(r.gx - gx) + Math.abs(r.gy - gy) <= 3 &&
    Math.abs(r.sx - ux) + Math.abs(r.sy - uy) <= 6 && r.pts.length && clearLine(state, ux, uy, ...r.pts[0], maxStep) && canCross(state, ux, uy, ...r.pts[0], 99));
  if (near) return near;
  if (state.time < nextSearch) return null;
  nextSearch = state.time + PATH_INTERVAL;
  const r = { ...findPath(state, ux, uy, gx, gy, maxStep), sx:ux, sy:uy, gx, gy, maxStep, at:state.time };
  recent.push(r);
  return r;
}

const canCross = (state, x0, y0, x1, y1, maxStep) =>
  !!state.land[y1]?.[x1] && !state.rocks[y1][x1] && Math.abs(state.heights[y1][x1] - state.heights[y0][x0]) <= maxStep;

function clearLine(state, x, y, x1, y1, maxStep) {
  const W = state.cols, H = state.rows;
  const { walk, height } = syncFlatGrid(state);
  const dx = Math.abs(x1 - x), dy = Math.abs(y1 - y), sx = Math.sign(x1 - x), sy = Math.sign(y1 - y);
  for (let ix = 0, iy = 0; ix + iy < dx + dy - 1;) {
    const px = x, py = y;
    if ((0.5 + ix) / dx < (0.5 + iy) / dy) { x += sx; ix++; } else { y += sy; iy++; }
    if (x < 0 || x >= W || y < 0 || y >= H) return false;
    const i0 = py * W + px, i1 = y * W + x;
    if (!walk[i1] || Math.abs(height[i1] - height[i0]) > maxStep) return false;
  }
  return true;
}

let seenAt = new Int32Array(0), cameFrom, stepsTo, searchId = 0;

function wideClear(state, x0, y0, x1, y1, r, maxStep) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  if (len < 1) return true;
  const W = state.cols, H = state.rows;
  const { walk, height } = syncFlatGrid(state);
  const ox = -(y1 - y0) / len * r, oy = (x1 - x0) / len * r, n = Math.ceil(len / (TILE / 4));
  for (const side of [-1, 1]) {
    let px = Math.floor((x0 + ox * side) / TILE), py = Math.floor((y0 + oy * side) / TILE);
    if (px < 0 || px >= W || py < 0 || py >= H || !state.land[py][px]) continue;
    for (let i = 1; i <= n && len * (1 - i / n) > TILE; i++) {
      const x = Math.floor((x0 + (x1 - x0) * i / n + ox * side) / TILE), y = Math.floor((y0 + (y1 - y0) * i / n + oy * side) / TILE);
      if (x !== px || y !== py) {
        if (x < 0 || x >= W || y < 0 || y >= H) return false;
        const i0 = py * W + px, i1 = y * W + x;
        if (!walk[i1] || Math.abs(height[i1] - height[i0]) > maxStep) return false;
      }
      px = x; py = y;
    }
  }
  return true;
}

function findPath(state, sx, sy, gx, gy, maxStep) {
  const W = state.cols, H = state.rows, total = W * H;
  if (sx < 0 || sx >= W || sy < 0 || sy >= H) return { pts: [], partial: true };
  const { walk, height } = syncFlatGrid(state);
  const h = (x, y) => Math.abs(gx - x) + Math.abs(gy - y);
  if (seenAt.length !== total) { seenAt = new Int32Array(total); cameFrom = new Int32Array(total); stepsTo = new Int32Array(total); }
  const start = sy * W + sx, buckets = [[start]], id = ++searchId, hStart = h(sx, sy);
  seenAt[start] = id; stepsTo[start] = 0;
  let best = start, bestH = hStart, seen = 0;
  for (let f = 0; f < buckets.length && seen < PATH_MAX_NODES && bestH > 1; f++) {
    const q = buckets[f];
    while (q?.length && seen++ < PATH_MAX_NODES && bestH > 1) {
      const i = q.pop(), x = i % W, y = (i / W) | 0, h0 = height[i], g = stepsTo[i] + 1;
      if (x + 1 < W) {
        const n = i + 1;
        if (seenAt[n] !== id && walk[n] && Math.abs(height[n] - h0) <= maxStep) {
          seenAt[n] = id; cameFrom[n] = i; stepsTo[n] = g;
          const nh = h(x + 1, y), nf = g + nh - hStart;
          (buckets[nf > f ? nf : f] ||= []).push(n);
          if (nh < bestH) { bestH = nh; best = n; }
        }
      }
      if (x > 0) {
        const n = i - 1;
        if (seenAt[n] !== id && walk[n] && Math.abs(height[n] - h0) <= maxStep) {
          seenAt[n] = id; cameFrom[n] = i; stepsTo[n] = g;
          const nh = h(x - 1, y), nf = g + nh - hStart;
          (buckets[nf > f ? nf : f] ||= []).push(n);
          if (nh < bestH) { bestH = nh; best = n; }
        }
      }
      if (y + 1 < H) {
        const n = i + W;
        if (seenAt[n] !== id && walk[n] && Math.abs(height[n] - h0) <= maxStep) {
          seenAt[n] = id; cameFrom[n] = i; stepsTo[n] = g;
          const nh = h(x, y + 1), nf = g + nh - hStart;
          (buckets[nf > f ? nf : f] ||= []).push(n);
          if (nh < bestH) { bestH = nh; best = n; }
        }
      }
      if (y > 0) {
        const n = i - W;
        if (seenAt[n] !== id && walk[n] && Math.abs(height[n] - h0) <= maxStep) {
          seenAt[n] = id; cameFrom[n] = i; stepsTo[n] = g;
          const nh = h(x, y - 1), nf = g + nh - hStart;
          (buckets[nf > f ? nf : f] ||= []).push(n);
          if (nh < bestH) { bestH = nh; best = n; }
        }
      }
    }
  }
  const tiles = [];
  for (let i = best; i !== start; i = cameFrom[i]) tiles.push([i % W, (i / W) | 0]);
  tiles.reverse();
  const pts = [];
  for (let i = 0, cx = sx, cy = sy; i < tiles.length;) {
    let j = i;
    while (j + 1 < tiles.length && j - i < 12 && wideClear(state, (cx + 0.5) * TILE, (cy + 0.5) * TILE, (tiles[j + 1][0] + 0.5) * TILE, (tiles[j + 1][1] + 0.5) * TILE, 9, maxStep) && canCross(state, ...(tiles[j]), ...tiles[j + 1], maxStep)) j++;
    [cx, cy] = tiles[j]; pts.push(tiles[j]); i = j + 1;
  }
  return { pts, partial: bestH > 1 };
}

function detour(state, u, def, tx, ty, maxStep, dt, reach) {
  const goal = { x:tx, y:ty };
  if (def.flying) return goal;
  const ux = Math.floor(u.x / TILE), uy = Math.floor(u.y / TILE), gx = Math.floor(tx / TILE), gy = Math.floor(ty / TILE);
  if (!state.land[uy]?.[ux]) return goal;
  let p = u.path;
  if (p && (Math.abs(p.gx - gx) + Math.abs(p.gy - gy) > 3 || state.time > p.until)) p = u.path = null;
  if (!p) {
    if ((u.pathCd = (u.pathCd || 0) - dt) > 0) return goal;
    u.pathCd = 0.5;
    if (clearLine(state, ux, uy, gx, gy, maxStep) && wideClear(state, u.x, u.y, tx, ty, Math.min(9, def.r || 9), maxStep)) return goal;
    const found = routeFor(state, ux, uy, gx, gy, maxStep);
    if (!found) return goal;
    p = u.path = { gx, gy, pts:found.pts.slice(), partial:found.partial, until:state.time + (found.partial ? 5 : 12) };
  }
  while (p.pts.length && Math.hypot((p.pts[0][0] + 0.5) * TILE - u.x, (p.pts[0][1] + 0.5) * TILE - u.y) <= reach) p.pts.shift();
  if (!p.pts.length) {
    if (p.partial) return { x:u.x, y:u.y };
    u.path = null; return goal;
  }
  return { x:(p.pts[0][0] + 0.5) * TILE, y:(p.pts[0][1] + 0.5) * TILE };
}

function walkTo(state, u, def, tx, ty, speed, maxStep, dt) {
  const wp = detour(state, u, def, tx, ty, maxStep, dt, Math.max(6, speed * dt));
  const dx = wp.x - u.x, dy = wp.y - u.y, d = Math.hypot(dx, dy);
  if (d > 1) { u.x += (dx / d) * speed * dt; u.y += (dy / d) * speed * dt; }
}

function unstick(u, prevX, prevY, speed, dt) {
  const walking = u.walkPhase !== u._phase;
  u._phase = u.walkPhase;
  if (u.nudgeT > 0) {
    u.nudgeT -= dt;
    const dx = (Math.floor(prevX / TILE) + 0.5) * TILE - prevX, dy = (Math.floor(prevY / TILE) + 0.5) * TILE - prevY;
    const d = Math.hypot(dx, dy), k = d > 0 ? Math.min(1, speed * dt / d) : 0;
    u.x = prevX + dx * k; u.y = prevY + dy * k;
  } else if (walking && Math.hypot(u.x - prevX, u.y - prevY) < speed * dt * 0.2) {
    if ((u.stuckT = (u.stuckT || 0) + dt) > 0.5) { u.nudgeT = 0.4; u.stuckT = 0; }
  } else u.stuckT = 0;
}
const ALT_COLS = ['#fb923c', '#67e8f9', '#facc15', '#c084fc', '#4ade80', '#fb7185'];

function unitShotOrigin(u, def) {
  if (u.unitId !== 'kingdomdragon') return { x: u.x, y: u.y, z: 0 };
  const h = (def.sz >= 35 ? 0.68 : 0.58) * (def.sz || 180);
  const asp = window.ART?.spriteAspect?.(def.sprite || u.unitId) || 0.72;
  const w = h / asp;
  const dx = (u.facing || 1) * w * 0.25;
  const wx = (dx / 28) * TILE;
  return { x: u.x + wx, y: u.y - wx, z: Math.round(h * 0.58) };
}

function stepAltAttack(data, state, u, def, byOwn, haste, myBns, dt) {
  const alts = def._alts || (def.altDmg > 0 ? [{
    dmg: def.altDmg, cd: def.altCd, range: def.altRange, splash: def.altSplash, ap: def.altAp,
    color: def.altColor, size: def.altSize, spd: def.altSpd, burnDps: def.altBurnDps,
    burnDur: def.altBurnDur, freeze: def.altFreeze, chain: def.altChain, mode: def.altMode
  }] : null);
  if (!alts?.length) return;
  const cds = (u.altCds ||= []);
  for (let idx = 0; idx < alts.length; idx++) {
    const a = alts[idx];
    if (!(a.dmg > 0)) continue;
    if (cds[idx] === undefined) cds[idx] = 0.25 + idx * 0.2;
    cds[idx] -= dt * haste * myBns.atkSpd;
    if (cds[idx] > 0) continue;

    const altRange = a.range || 180;
    const mode = a.mode || 'enemy';
    let tgt = null, isB = false, tx = 0, ty = 0, blind = false;

    if (mode === 'blind' || mode === 'scatter' || mode === 'random') {
      if (state.peaceful[u.owner]) { cds[idx] = 0.4; continue; }
      blind = true;
    } else {
      const candU = [];
      forEachUnitInRadius(state, u.x, u.y, altRange, e => {
        if (foe(e.owner, u.owner) && (e.owner !== 3 || e.isWave)) candU.push(e);
      });
      if (candU.length) {
        tgt = candU[Math.floor(Math.random() * candU.length)];
      } else {
        const candB = [];
        for (let ow = 1; ow <= 3; ow++) {
          if (!foe(ow, u.owner)) continue;
          const list = byOwn[ow];
          for (let bi = 0; bi < list.length; bi++) {
            if (distToBldg(list[bi], u.x, u.y) <= altRange) candB.push(list[bi]);
          }
        }
        if (candB.length) { tgt = candB[Math.floor(Math.random() * candB.length)]; isB = true; }
      }
      if (tgt) { tx = tgt.x; ty = tgt.y; }
      else if (state.peaceful[u.owner]) { cds[idx] = 0.2; continue; }
      else blind = true; // nothing in range: fire anyway
    }

    if (blind) {
      const ang = Math.random() * Math.PI * 2, dist = 45 + Math.random() * Math.max(20, altRange - 45);
      tx = Math.max(TILE, Math.min(state.ww - TILE, u.x + Math.cos(ang) * dist));
      ty = Math.max(TILE, Math.min(state.wh - TILE, u.y + Math.sin(ang) * dist));
    }

    cds[idx] = Math.max(0.15, a.cd || 2.5);
    let dmg = a.dmg * (u.bannerTimer > 0 ? 1.45 : 1.0);
    let ap = !!a.ap, splash = a.splash || 0, spd = a.spd || 340;
    let burnDps = a.burnDps || 0, burnDur = a.burnDur || 0, freeze = a.freeze || 0, chain = a.chain || 0;
    let color = a.color === 'random' ? ALT_COLS[Math.floor(Math.random() * ALT_COLS.length)] : a.color;
    let pw = a.size || (splash > 0 ? 7 : 5);

    if (mode === 'chaos') {
      const roll = Math.floor(Math.random() * 4);
      if (roll === 0) { color ||= '#fb923c'; splash = Math.max(splash, 48); burnDps = Math.max(burnDps, 10); burnDur = Math.max(burnDur, 4); pw = Math.max(pw, 7); }
      else if (roll === 1) { color ||= '#67e8f9'; freeze = Math.max(freeze, 2.2); pw = Math.max(pw, 6); }
      else if (roll === 2) { color ||= '#facc15'; chain = Math.max(chain, 2); ap = true; spd = Math.max(spd, 450); }
      else { color ||= '#c084fc'; ap = true; dmg *= 1.4; pw = Math.max(pw, 6); }
    }

    color ||= (splash > 0 ? '#fb923c' : (u.owner === 1 ? '#67e8f9' : '#fda4af'));
    sfxAt(state, splash > 0 ? 'boom' : 'bow', u.x, u.y);
    const so = unitShotOrigin(u, def);
    state.projectiles.push({
      owner: u.owner, x: so.x, y: so.y, pz: so.z, startZ: so.z, dist0: Math.hypot(tx - so.x, ty - so.y) || 1,
      target: tgt, tx, ty, isB, isProp: false, blind, isAlt: true,
      spd, dmg, ap, splash, sm: 1, color, pw, ph: splash > 0 ? pw : Math.max(2, Math.round(pw * 0.6)),
      attUnit: u, burnDps, burnDur, freeze, chain, chainRange: def.chainRange || 130, chainMult: def.chainMult || 0.75
    });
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
      if (u.tx !== undefined) { const k = 1 - Math.exp(-rawDt * 10); u.x += (u.tx - u.x) * k; u.y += (u.ty - u.y) * k; }
    }
    for (const ch of state.chests) if (ch.beaconT > 0) ch.beaconT = Math.max(0, ch.beaconT - rawDt);
    for (let i = state.effects.length - 1; i >= 0; i--) if ((state.effects[i].t += rawDt) >= state.effects[i].dur) state.effects.splice(i, 1);
    for (let i = (state.pings?.length || 0) - 1; i >= 0; i--) if ((state.pings[i].t += rawDt) >= state.pings[i].dur) state.pings.splice(i, 1);
    return;
  }

  const dt = rawDt * speedMult;
  state.time += dt;
  stepFlow(data, state, dt);

  for (const ch of state.chests) if (ch.beaconT > 0) ch.beaconT = Math.max(0, ch.beaconT - dt);

  const tc = { 1:0, 2:0 }, kSets = { 1: new Set(), 2: new Set() };
  for (const b of state.buildings) {
    if (b.owner === 1 || b.owner === 2) kSets[b.owner].add(getStructDef(data, b.cardId)?.name || b.cardId);
  }
  state.kingdom = { 1: kSets[1].size, 2: kSets[2].size };
  for (const b of state.buildings) {
    if (b.owner !== 1 && b.owner !== 2) continue;
    const wantKgHp = (state.kingdom[b.owner] || 0) * 10, prevKgHp = b.kingdomHp || 0;
    if (wantKgHp !== prevKgHp) {
      const diff = wantKgHp - prevKgHp;
      b.maxHp = Math.max(1, b.maxHp + diff);
      if (diff > 0) b.hp = Math.min(b.maxHp, b.hp + diff);
      else b.hp = Math.min(b.hp, b.maxHp);
      b.kingdomHp = wantKgHp;
    }
  }
  state.kingdomRewards ||= { 1: {}, 2: {} };
  const bns = {
    1:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0, shopSlots:3, chickenMult:1 },
    2:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0, shopSlots:3, chickenMult:1 }
  };
  for (const ow of [1, 2]) {
    const k = state.kingdom[ow], kr = (state.kingdomRewards[ow] ||= {}), o = bns[ow];
    const notify = (m) => {
      if (ow === state.myId) ui.onKingdom?.(m);
      else if (state.pvpMode === 'host' && ow === 2) state.netEvents.push({ t:'kg', m });
    };
    if (k >= 10) { o.shopSlots++; if (!kr.r10) { kr.r10 = true; notify(10); } }
    if (k >= 20) { o.drawSpd += 0.10; if (!kr.r20) { kr.r20 = true; notify(20); } }
    if (k >= 30) {
      o.shopSlots++;
      if (!kr.r30) {
        kr.r30 = true;
        giveCardToHand(data, state, ui, ow, 'dragonegg', true);
        if (data.CARDS.dragonegg) {
          if (ow === state.myId) ui.onDrawAnim?.('dragonegg');
          else if (state.pvpMode === 'host' && ow === 2) state.netEvents.push({ t:'draw', id:'dragonegg' });
        }
        notify(30);
      }
    }
    if (k >= 40 && !kr.r40) {
      kr.r40 = true;
      hatchDragonEgg(data, state, ui, ow);
      giveCardToHand(data, state, ui, ow, 'kingdomdragon', true);
      if (data.CARDS.kingdomdragon) {
        if (ow === state.myId) ui.onDrawAnim?.('kingdomdragon');
        else if (state.pvpMode === 'host' && ow === 2) state.netEvents.push({ t:'draw', id:'kingdomdragon' });
      }
      notify(40);
    }
  }
  for (const mt of state.mapTowers) {
    mt.p1 = false; mt.p2 = false;
    for (const b of state.buildings) if (rectsNear(mt, b, mt.rad)) { if (b.owner === 1) mt.p1 = true; else if (b.owner === 2) mt.p2 = true; }
    for (const ow of [1, 2]) if ((ow === 1 && mt.p1) || (ow === 2 && mt.p2)) {
      tc[ow]++; const o = bns[ow];
      if (mt.bonus === 'dmg') o.dmg += 0.05; else if (mt.bonus === 'gold') o.gold += 0.10;
      else if (mt.bonus === 'regen') o.regen += 3; else if (mt.bonus === 'draw') o.drawSpd += 0.05;
      else if (mt.bonus === 'overheal') o.overheal += 15; else if (mt.bonus === 'thorns') o.thorns += 0.20;
      else if (mt.bonus === 'shop') o.shopSlots++;
      else if (mt.bonus === 'chicken') o.chickenMult += 9;
    }
  }
  state.towerBonus = tc; state.bonuses = bns;
  for (const ow of [1, 2]) {
    const ps = state.p[ow], target = bns[ow].shopSlots;
    if (!ps || ps.shop.length === target) continue;
    while (ps.shop.length < target) { (ps.jit ||= [])[ps.shop.length] = rollJit(); ps.shop.push(rollShop(data, state)); }
    while (ps.shop.length > target) {
      const emptyIdx = ps.shop.lastIndexOf(null);
      if (emptyIdx !== -1) { ps.shop.splice(emptyIdx, 1); ps.jit?.splice(emptyIdx, 1); }
      else { ps.shop.pop(); if (ps.jit) ps.jit.length = ps.shop.length; }
    }
    if (ow === state.myId) ui.onHudDirty?.();
  }
  stepEarth(state, dt);
  stepSkeletonMonument(data, state, dt);
  stepGoblinMonument(data, state, dt);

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
    // a herd takes one slot for as long as any of it is alive
    const wildCount = new Set(state.units.filter(u => u.owner === 3 && !u.isWave && !u.guard).map(u => u.herd || u.id)).size;
    const kinds = wildKinds(data), pool = data.UNITS.deer ? [...kinds, 'deer'] : kinds; // deer twice as often
    const cap = kinds.reduce((n, k) => n + (WILD_START[k] || 4), -1);
    if (wildCount < cap && pool.length) spawnWildlife(data, state, pool[Math.floor(Math.random() * pool.length)]);
  }

  buildSpatialGrid(state);
  const sc = getSC(state);
  if (sc.tauntVer !== state.bldgVer) {
    sc.tauntVer = state.bldgVer;
    sc.tauntBldgs.length = 0;
    for (let i = 0; i < state.buildings.length; i++) {
      const b = state.buildings[i], sd = getStructDef(data, b.cardId), tr = sd?.tauntRadius || (b.cardId === 'wall' ? 135 : 0);
      if (tr > 0) sc.tauntBldgs.push({ b, tr });
    }
  }
  const tauntBldgs = sc.tauntBldgs;

  const bById = sc.bById, byOwn = sc.byOwn;
  if (sc.bMapVer !== state.bldgVer) {
    sc.bMapVer = state.bldgVer;
    bById.clear();
    byOwn[1].length = 0; byOwn[2].length = 0; byOwn[3].length = 0;
    for (let i = 0; i < state.buildings.length; i++) {
      const b = state.buildings[i];
      bById.set(b.id, b);
      (byOwn[b.owner] || (byOwn[b.owner] = [])).push(b);
    }
  }
  const hasEnemyBldg = {
    1: COOP ? byOwn[3].length > 0 : (byOwn[2].length + byOwn[3].length) > 0,
    2: COOP ? byOwn[3].length > 0 : (byOwn[1].length + byOwn[3].length) > 0,
    3: (byOwn[1].length + byOwn[2].length) > 0
  };

  const propById = sc.propById;
  if (sc.pMapLen !== state.props.length || sc.pFirstId !== state.props[0]?.id) {
    sc.pMapLen = state.props.length;
    sc.pFirstId = state.props[0]?.id;
    propById.clear();
    for (let i = 0; i < state.props.length; i++) { const p = state.props[i]; propById.set(p.id, p); }
  }

  const prof = AI_PROFILES[state.diff], inc = { 1:0.6, 2: (state.pvpMode || state.gameMode === 'defense') ? 0.6 : prof.baseInc };
  const whInc = { 1:0, 2:0 }, stInc = { 1:0, 2:0 }, drawMult = { 1:1, 2:1 };
  const shInc = Object.fromEntries(SHARDS.map(t => [t, { 1: 0, 2: 0 }]));
  const fdInc = { 1: 0, 2: 0 }, gmInc = { 1: 0, 2: 0 }, faInc = { 1: 0, 2: 0 }, slInc = { 1: 0, 2: 0 }, lbInc = { 1: 0, 2: 0 };
  const econTrack = [];
  for (const b of state.buildings) {
    if (b.dropT !== undefined && b.dropT < b.dropDur) {
      b.dropT = Math.min(b.dropDur, b.dropT + dt);
      if (b.dropT >= b.dropDur && !b.landed) { b.landed = true; spawnDust(state, b.x, b.y); sfxAt(state, 'place', b.x, b.y); }
    }
    if (b.owner === 3) { const sd = getStructDef(data, b.cardId); if (sd) stepWaveStructure(data, state, b, sd, dt); continue; }
    if (bns[b.owner].regen > 0 && b.hp < b.maxHp) {
      const gain = Math.min(b.maxHp - b.hp, bns[b.owner].regen * dt);
      b.hp += gain;
      b._regAcc = (b._regAcc || 0) + gain;
      if (b._regAcc >= 3) { addHealNum(state, b, b._regAcc, true); b._regAcc = 0; }
    }
    const c = getStructDef(data, b.cardId); if (!c) continue;
    if (c.drawSpd) bns[b.owner].drawSpd += c.drawSpd;
    if (c.opDrawSlow && !COOP) drawMult[b.owner === 1 ? 2 : 1] *= Math.max(0.1, 1 - c.opDrawSlow);
    if (c.bType === 'econ' || c.foodIncome || c.gemIncome || c.faithIncome || c.steelIncome || c.lumberIncome || SHARDS.some(t => c[`${t}shardIncome`])) {
      const { gBase, wBase, sBase, fBase, mBase, faBase, slBase, lbBase, shRate } = bldgRates(data, state, b, c);
      fdInc[b.owner] += fBase; gmInc[b.owner] += mBase;
      b._shRate = shRate;
      for (const t of SHARDS) shInc[t][b.owner] += shRate[t];
      faInc[b.owner] += faBase; slInc[b.owner] += slBase; lbInc[b.owner] += lbBase;
      inc[b.owner] += gBase;
      whInc[b.owner] += wBase;
      stInc[b.owner] += sBase;
      if (b.owner === 1 || state.pvpMode === 'host' || b.cardId === 'smithy') {
        econTrack.push({ b, gBase, wBase, sBase, fBase, mBase, faBase, slBase, lbBase });
      }
    }
    if (c.bType === 'barracks' && hasSpawnUnit(data, c.unit)) {
      const cl = adjBldgs(state, b, o => (getStructDef(data, o.cardId)?.adjSpawn || 0) > 0), iv = c.interval || 9.0;
      b.timer += dt * (1 + cl.reduce((s, x) => s + getStructDef(data, x.cardId).adjSpawn, 0)) * bns[b.owner].spawn;
      // a patrol rally ends with the building it guards
      if (b.rallyPoint?.bldgId && !state.buildings.some(o => o.id === b.rallyPoint.bldgId && o.owner === b.owner)) b.rallyPoint = null;
      if (b.timer >= iv) {
        b.timer -= iv;
        const fg = adjBldgs(state, b, o => { const sd = getStructDef(data, o.cardId); return (sd?.adjDmg || 0) > 0 || (sd?.adjArmor || 0) > 0; });
        const dmgM = 1 + fg.reduce((s, f) => s + (getStructDef(data, f.cardId).adjDmg || 0), 0);
        const armB = fg.reduce((s, f) => s + (getStructDef(data, f.cardId).adjArmor || 0), 0);
        const sx = b.rot ? b.x : (b.x + b.w * TILE / 2 + 12);
        const sy = b.rot ? (b.y + b.h * TILE / 2 + 12) : b.y;
        let spawnedVehicle = false;
        const randomSpawn = isRandomUnitSpec(c.unit);
        for (let i = 0; i < (c.count || 1); i++) {
          const uid = resolveSpawnUnit(data, c.unit);
          if (!uid) continue;
          if (data.UNITS[uid]?.vehicle) spawnedVehicle = true;
          const spawned = spawnUnit(data, state, b.owner, uid, sx, sy, { dmgMult:dmgM, armor:armB }, null, false);
          if (spawned && randomSpawn) addBeam(state, spawned.x, spawned.y, '#38bdf8', '#e0f2fe', 85, 10, 0.7);
          if (spawned && b.rallyPoint) sendToRally(spawned, b.rallyPoint);
        }

        let boosted = false, oy = 0, totalChargeGain = 0;
        if (state.wheat[b.owner] >= 6) {
          const wUsed = 6;
          state.wheat[b.owner] -= wUsed;
          const prevT = b.timer;
          b.timer = Math.min(iv * 0.9, b.timer + iv * 0.35);
          totalChargeGain += (b.timer - prevT);
          addRing(state, b.x, b.y, Math.max(b.w, b.h) * 0.75, '#fde047');
          addResText(state, b.x, b.y, `-${wUsed} Wheat`, '#fde047', b.owner, oy);
          oy += 14;
          boosted = true;
        }
        if (spawnedVehicle && state.lumber[b.owner] >= 6) {
          const lUsed = 6;
          state.lumber[b.owner] -= lUsed;
          const prevT = b.timer;
          b.timer = Math.min(iv * 0.9, b.timer + iv * 0.35);
          totalChargeGain += (b.timer - prevT);
          addRing(state, b.x, b.y, Math.max(b.w, b.h) * 0.88, '#a3e635');
          addResText(state, b.x, b.y, `-${lUsed} Lumber`, '#a3e635', b.owner, oy);
          oy += 14;
          boosted = true;
        }
        if (totalChargeGain > 0.01) {
          const chgPct = Math.max(1, Math.round((totalChargeGain / iv) * 100));
          addResText(state, b.x, b.y, `+${chgPct} Charge`, '#67e8f9', b.owner, oy);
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
          const minted = giveCardToHand(data, state, ui, b.owner, cid);
          spawnedName = data.CARDS[cid]?.name || cid;
          if (minted) {
            if (b.owner === state.myId) { ui.onDrawAnim?.(minted); ui.onSfxUI?.('draw'); }
            else if (state.pvpMode === 'host' && b.owner === 2) state.netEvents.push({ t:'draw', id:minted });
          }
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
          owner:b.owner, x:b.x, y:b.y, target:best, tx:best.x, ty:best.y, isB:false, isProp:false, spd:pSpd, dmg: dmg * highGround(data, state, b.x, b.y, best, false), ap:true,
          splash:c.splash || 0, sm:splashMult(c), color:pCol, pw:pSz, ph:c.splash ? pSz : Math.max(2, Math.round(pSz * 0.6)),
          burnDps: c.burnDps || 0, burnDur: c.burnDur || 0, freeze: c.freeze || 0, chain: c.chain || 0, chainRange: c.chainRange || 130, chainMult: c.chainMult || 0.75
        });
      }
    }
    if ((c.healPerSec || 0) > 0 && (b.timer += dt) >= 1) {
      b.timer -= 1;
      const h = c.healPerSec, rad = c.healRadius || 120; let ok = false;
      forEachUnitInRadius(state, b.x, b.y, rad, u => {
        if (u.owner === b.owner && u.hp < u.maxHp) {
          const before = u.hp;
          u.hp = Math.min(u.maxHp, u.hp + h);
          if (u.hp - before >= 1) addHealNum(state, u, u.hp - before, false);
          ok = true;
        }
      });
      if (ok) { addRing(state, b.x, b.y, rad / TILE, 'rgba(74,222,128,0.45)'); sfxAt(state, 'heal', b.x, b.y); }
    }
  }

  // where each resource's per-second total is tracked, for unit production
  const unitInc = { gold:inc, wheat:whInc, stone:stInc, lumber:lbInc, food:fdInc, gem:gmInc, faith:faInc, steel:slInc,
    ...Object.fromEntries(SHARDS.map(t => [`${t}shard`, shInc[t]])) };

  state.drawMult = drawMult;
  for (const ow of (state.pvpMode ? [1, 2] : [1])) {
    const ps = state.p[ow], effDraw = Math.max(0.25, bns[ow].drawSpd * drawMult[ow]);
    if (ps.hand.length < SOFT_HAND) stepDraw(data, state, ui, ow, DRAW_INT, dt * effDraw, true);
    else bankDraw(state, ow, DRAW_INT, dt * effDraw);
  }

  inc[1] *= bns[1].gold; inc[2] *= bns[2].gold;
  state.income = inc; state.gold[1] += inc[1] * dt; state.gold[2] += inc[2] * dt;
  state.wheatInc = whInc; state.wheat[1] += whInc[1] * dt; state.wheat[2] += whInc[2] * dt;
  state.stoneInc = stInc; state.stone[1] += stInc[1] * dt; state.stone[2] += stInc[2] * dt;
  state.foodInc = fdInc; state.food[1] += fdInc[1] * dt; state.food[2] += fdInc[2] * dt;
  state.gemInc = gmInc; state.gem[1] += gmInc[1] * dt; state.gem[2] += gmInc[2] * dt;
  state.faithInc = faInc; state.faith[1] = Math.min(FAITH_MAX, Math.max(0, state.faith[1] + faInc[1] * dt)); state.faith[2] = Math.min(FAITH_MAX, Math.max(0, state.faith[2] + faInc[2] * dt));
  stepShards(state, shInc, dt);
  stepOverflow(data, state, ui, dt);
  state.steelInc = slInc; state.steel[1] += slInc[1] * dt; state.steel[2] += slInc[2] * dt;
  stepRipples(data, state, dt);
  state.lumberInc = lbInc; state.lumber[1] += lbInc[1] * dt; state.lumber[2] += lbInc[2] * dt;
  if ((state.foodTick += dt) >= 3) { state.foodTick -= 3; eatApples(data, state); }

  for (const { b, gBase, wBase, sBase, fBase, mBase, faBase, slBase, lbBase } of econTrack) {
    b._fAcc = (b._fAcc || 0) + fBase * dt;
    b._mAcc = (b._mAcc || 0) + mBase * dt;
    b._faAcc = (b._faAcc || 0) + faBase * dt;
    b._slAcc = (b._slAcc || 0) + slBase * dt;
    b._lbAcc = (b._lbAcc || 0) + lbBase * dt;
    const gRate = gBase * bns[b.owner].gold;
    b._gAcc = (b._gAcc || 0) + gRate * dt;
    b._wAcc = (b._wAcc || 0) + wBase * dt;
    b._sAcc = (b._sAcc || 0) + sBase * dt;
    const shAcc = (b._shAcc ||= {});
    for (const t of SHARDS) shAcc[t] = (shAcc[t] || 0) + (b._shRate?.[t] || 0) * dt;
    if ((b._prodT = (b._prodT || 0) + dt) >= 1.2) {
      b._prodT -= 3.0;
      let oy = 0;
      if (b._gAcc >= 1) { const v = Math.floor(b._gAcc); b._gAcc -= v; addResText(state, b.x, b.y, `+${v} Gold`, '#f5c451', b.owner, oy); oy += 14; }
      if (b._wAcc >= 1) { const v = Math.floor(b._wAcc); b._wAcc -= v; addResText(state, b.x, b.y, `+${v} Wheat`, '#fde047', b.owner, oy); oy += 14; }
      if (b._sAcc >= 1) { const v = Math.floor(b._sAcc); b._sAcc -= v; addResText(state, b.x, b.y, `+${v} Stone`, '#cbd5e1', b.owner, oy); oy += 14; }
      if (b._fAcc >= 1) { const v = Math.floor(b._fAcc); b._fAcc -= v; addResText(state, b.x, b.y, `+${v} Apples`, '#f87171', b.owner, oy); oy += 14; }
      if (b._mAcc >= 1) { const v = Math.floor(b._mAcc); b._mAcc -= v; addResText(state, b.x, b.y, `+${v} Prisms`, '#e879f9', b.owner, oy); oy += 14; }
      if (b._faAcc >= 1) { const v = Math.floor(b._faAcc); b._faAcc -= v; addResText(state, b.x, b.y, `+${v} Faith`, '#fef08a', b.owner, oy); oy += 14; }
      if (b._lbAcc >= 1) { const v = Math.floor(b._lbAcc); b._lbAcc -= v; addResText(state, b.x, b.y, `+${v} Lumber`, '#a3e635', b.owner, oy); oy += 14; }
      for (const t of SHARDS) if (shAcc[t] >= 1) {
        const v = Math.floor(shAcc[t]), [label, color] = RES_INFO[`${t}shard`]; shAcc[t] -= v;
        addResText(state, b.x, b.y, `+${v} ${label}`, color, b.owner, oy); oy += 14;
      }
      if (b._slAcc >= 1) {
        let v = Math.floor(b._slAcc);
        b._slAcc -= v;
        let usedL = 0, usedS = 0;
        if (b.cardId === 'smithy' && state.lumber[b.owner] >= 2 && state.stone[b.owner] >= 1) {
          state.lumber[b.owner] -= 2;
          state.stone[b.owner] -= 1;
          state.steel[b.owner] += 1;
          v += 1;
          usedL = 2;
          usedS = 1;
        }
        addResText(state, b.x, b.y, `+${v} Steel`, '#94a3b8', b.owner, oy); oy += 14;
        if (usedL) { addResText(state, b.x, b.y, `-${usedL} Lumber`, '#a3e635', b.owner, oy); oy += 14; }
        if (usedS) { addResText(state, b.x, b.y, `-${usedS} Stone`, '#cbd5e1', b.owner, oy); oy += 14; }
      }
    }
  }

  if ((state.stoneTick += dt) >= 3) {
    state.stoneTick -= 3;
    for (const ow of [1, 2]) {
      let budget = Math.min(20, Math.floor(state.stone[ow]));
      if (budget < 1) continue;
      const hurt = state.buildings.filter(b => (b.owner === ow || (COOP && b.cardId === 'crystal')) && b.hp < b.maxHp)
        .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp);
      // deal one stone at a time around the damaged buildings, worst first
      const share = new Map();
      for (let dealt = true; budget > 0 && dealt;) {
        dealt = false;
        for (const b of hurt) {
          const n = share.get(b) || 0;
          if (budget < 1 || n * 9 >= b.maxHp - b.hp) continue;
          share.set(b, n + 1); budget--; dealt = true;
        }
      }
      for (const [b, used] of share) {
        const healed = Math.min(b.maxHp - b.hp, used * 9);
        state.stone[ow] -= used;
        b.hp += healed;
        addRing(state, b.x, b.y, Math.max(b.w, b.h) * 0.5, '#cbd5e1');
        addResText(state, b.x, b.y, `-${used} Stone`, '#cbd5e1', ow, 0);
        addHealNum(state, b, healed, true);
      }
    }
  }

  const uById = sc.uById;
  uById.clear();
  let cntU1 = 0, cntU2 = 0, cntWave = 0;
  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i];
    uById.set(u.id, u);
    if (u.hp > 0) {
      if (u.owner === 1) cntU1++;
      else if (u.owner === 2) cntU2++;
      else if (u.isWave) cntWave++;
    }
  }
  const hasEnemyUnit = {
    1: COOP ? cntWave > 0 : (cntU2 + cntWave) > 0,
    2: COOP ? cntWave > 0 : (cntU1 + cntWave) > 0,
    3: (cntU1 + cntU2) > 0
  };
  const isResting = state.gameMode === 'defense' && state.td?.phase === 'rest' && byOwn[3].length === 0;

  sc.wetUnits.length = 0;
  sc.wetDirty = false;
  stepOrbits(data, state, dt);
  stepBooms(data, state);
  stepAbilities(data, state, forEachUnitInRadius, foe, (e, dmg, u) => applyDmg(data, state, e, dmg, false, false, u.owner, false, u));

  for (const u of state.units) {
    const def = unitDef(data, u); if (!def) continue;
    const effR = unitRadius(data, u);
    const maxStep = (def.titan || u.isBoss) ? 3 : 1;
    if (u.dropT !== undefined && u.dropT < u.dropDur) {
      u.dropT = Math.min(u.dropDur, u.dropT + dt);
      if (u.dropT >= u.dropDur && !u.landed) { u.landed = true; spawnDust(state, u.x, u.y, true, 2, 4); sfxAt(state, 'place', u.x, u.y); }
      u._px = u.x; u._py = u.y;
      continue;
    }

    syncUnitTotemHp(data, state, u);

    if (!u._spawnDmgDone) {
      u._spawnDmgDone = true;
      if (def.spawnDmg > 0) {
        const rad = def.spawnDmgRad || 90;
        const tgt = def.spawnDmgTarget || 'all';
        addRing(state, u.x, u.y, rad / TILE, '#fb7185', true, '#fb7185', 0.32);
        sfxAt(state, 'boom', u.x, u.y);
        if (tgt !== 'buildings') forEachUnitInRadius(state, u.x, u.y, rad, e => {
          if (foe(e.owner, u.owner)) applyDmg(data, state, e, def.spawnDmg, true, false, u.owner, false, u);
        });
        if (tgt !== 'units') for (const b of state.buildings) if (foe(b.owner, u.owner) && distToBldg(b, u.x, u.y) <= rad) {
          applyDmg(data, state, b, def.spawnDmg * (tgt === 'buildings' ? 1 : 0.5), true, true, u.owner, false, u);
        }
      }
    }

    if (u.rallyPending) {
      delete u.rallyPending;
      forEachUnitInRadius(state, u.x, u.y, def.rally, a => {
        if (a === u || a.owner !== u.owner || a.hp <= 0) return;
        a.oh = (a.oh || 0) + RALLY_OH;
        a.rallyTimer = Math.max(a.rallyTimer || 0, def.rallyDur);
      });
      addRing(state, u.x, u.y, def.rally / TILE, '#fde047', true, '#fde047', 0.35);
    }

    const prevX = u.x, prevY = u.y;
    const myBns = bns[u.owner] || { move:1, atkSpd:1, range:1, regen:0 };
    if (myBns.regen > 0 && u.hp < u.maxHp) {
      const gain = Math.min(u.maxHp - u.hp, myBns.regen * dt);
      u.hp += gain;
      u._regAcc = (u._regAcc || 0) + gain;
      if (u._regAcc >= 3) { addHealNum(state, u, u._regAcc, false); u._regAcc = 0; }
    }
    if (u.bannerTimer > 0) u.bannerTimer -= dt;
    if (u.rallyTimer > 0) u.rallyTimer -= dt;
    const frozen = u.slowTimer > 0;
    if (frozen) { u.slowTimer -= dt; if (u.slowTimer < 0) u.slowTimer = 0; }

    if (u.charmTimer > 0) {
      u.charmTimer -= dt;
      if (u.charmTimer <= 0) {
        u.charmTimer = 0;
        if (u.charmOrigOwner) {
          u.owner = u.charmOrigOwner; u.charmOrigOwner = 0;
          if (u.charmWave) { u.isWave = false; u.charmWave = false; }
          u.order = null; u.aggroId = null; u.scanId = null; u.bScanId = null; u.flyTgtId = null; u.targetPropId = null; u.stallT = 0; u.combatIdleT = 0; u.facing = u.owner === 1 ? 1 : -1;
          state.selectedUnits.delete(u.id); addRing(state, u.x, u.y, 1.0, '#c084fc');
        }
      }
    }

    const ugx = Math.floor(u.x / TILE), ugy = Math.floor(u.y / TILE);
    u.inWater = !def.flying && isWater(state, ugx, ugy);
    if (u.inWater && u.hp > 0) sc.wetUnits.push(u);
    u.onRoad = !def.flying && !u.inWater && isRoad(state, ugx, ugy);

    if (u.burnTimer > 0) {
      if (u.inWater) { u.burnTimer = 0; u.burnDps = 0; u.burnTick = 0; addRing(state, u.x, u.y, 1.0, '#67e8f9'); }
      else {
        u.burnTimer -= dt; u.burnTick = (u.burnTick || 0) + dt;
        if (u.burnTick >= 0.5) {
          u.burnTick -= 0.5; const bDmg = u.burnDps * 0.5; dealRaw(u, bDmg); addDmgNum(state, u, bDmg, false);
          if (u.owner === 3 && !u.isWave && (u.burnOwner === 1 || u.burnOwner === 2)) u.lastHitOwner = u.burnOwner;
        }
        if (u.burnTimer <= 0) { u.burnTimer = 0; u.burnDps = 0; u.burnTick = 0; }
      }
    }

    if (frozen) { u._px = u.x; u._py = u.y; continue; }

    if (u.owner === 1 || u.owner === 2) {
      let producing = false;
      const acc = u._rAcc || {};
     if (def.gain && typeof def.gain === 'object') for (const res in def.gain) {
        if (!unitInc[res]) continue;
        const rate = def.gain[res] * unitGainMult(state, u.owner, res);
        unitInc[res][u.owner] += rate;
        const total = Math.max(0, (state[res][u.owner] || 0) + rate * dt);
        state[res][u.owner] = res === 'faith' ? Math.min(FAITH_MAX, total) : total;
        acc[res] = (acc[res] || 0) + rate * dt;
        producing = true;
      }
      if (producing) {
        u._rAcc = acc;
        if ((u._prodT = (u._prodT || 0) + dt) >= 3) {
          u._prodT -= 3;
          let oy = 0;
          for (const res in acc) if (Math.abs(acc[res]) >= 1) {
            const v = Math.trunc(acc[res]), [label, color] = RES_INFO[res]; acc[res] -= v;
            addResText(state, u.x, u.y, `${v > 0 ? '+' : ''}${v} ${label}`, color, u.owner, oy); oy += 14;
          }
        }
      }
    }

    const haste = u.bannerTimer > 0 ? 1.5 : 1.0;
    const moveSpd = def.spd * haste * (u.rallyTimer > 0 ? RALLY_SPD : 1) * myBns.move * (u.inWater ? 0.5 : (u.onRoad ? 1.12 : 1.0));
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

    if (u.owner === 3 && !u.isWave) {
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
        clampGroundUnit(state, u, def, prevX, prevY, effR, maxStep); u._px = u.x; u._py = u.y;
        continue;
      }
      let wTgt = null;
      if (u.unitId === 'bear' || u.guard) {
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
        if (dist <= def.range + unitRadius(data, wTgt)) {
          if (u.atkCd <= 0) {
            u.atkCd = def.cd;
            if ((data.UNITS[u.unitId]?.range || 0) > 40) {
              sfxAt(state, 'bow', u.x, u.y);
              const pSz = def.projSize || (def.splash ? 7 : 5), pCol = def.projColor || (def.splash ? '#fb923c' : '#4ade80'), pSpd = def.projSpd || 320;
              state.projectiles.push({ owner:3, x:u.x, y:u.y, target:wTgt, tx:wTgt.x, ty:wTgt.y, isB:false, isProp:false, spd:pSpd, dmg:u.dmg, ap:def.ap, splash:def.splash || 0, sm:splashMult(def), color:pCol, pw:pSz, ph:def.splash ? pSz : Math.max(2, Math.round(pSz * 0.6)), attUnit:u, burnDps: def.burnDps || 0, burnDur: def.burnDur || 0, freeze: def.freeze || 0, chain: def.chain || 0, chainRange: def.chainRange || 130, chainMult: def.chainMult || 0.75 });
            } else {
              applyDmg(data, state, wTgt, u.dmg, def.ap, false, 3, true, u);
              if (def.chain > 0) triggerChainLightning(data, state, wTgt, false, u.dmg, 3, def.chain, def.chainRange || 130, def.chainMult || 0.75, def, u);
            }
          }
        } else { u.x += (dx / dist) * moveSpd * dt; u.y += (dy / dist) * moveSpd * dt; u.walkPhase += dt * 10; }
      } else {
        if ((u.wanderTimer -= dt) <= 0) { u.wanderTimer = 2.5 + Math.random() * 3; u.wanderX = u.homeX + (Math.random() - 0.5) * 110; u.wanderY = u.homeY + (Math.random() - 0.5) * 110; }
        const dx = u.wanderX - u.x, dy = u.wanderY - u.y, d = Math.hypot(dx, dy);
        if (d > 8) { u.x += (dx / d) * moveSpd * 0.45 * dt; u.y += (dy / d) * moveSpd * 0.45 * dt; u.facing = (dx - dy) >= 0 ? 1 : -1; u.walkPhase += dt * 6; }
      }
      clampGroundUnit(state, u, def, prevX, prevY, effR, maxStep); u._px = u.x; u._py = u.y;
      continue;
    }

    if (u.retreating && u.owner === 3 && u.isWave) {
      const portals = state.td?.portals || [];
      let nearPt = null, bestPD = Infinity;
      for (const pt of portals) {
        const d = Math.hypot(pt.x - u.x, pt.y - u.y);
        if (d < bestPD) { bestPD = d; nearPt = pt; }
      }
      if (nearPt && bestPD <= 32) {
        addRing(state, u.x, u.y, 0.9, '#c084fc');
        u.escapedPortal = true;
        u.hp = 0;
        u._px = u.x; u._py = u.y;
        continue;
      }
      if (def.flying && nearPt) {
        const dx = nearPt.x - u.x, dy = nearPt.y - u.y, d = Math.hypot(dx, dy) || 1;
        u.x += (dx / d) * moveSpd * dt; u.y += (dy / d) * moveSpd * dt;
        if (Math.abs(dx - dy) > 0.5) u.facing = (dx - dy) >= 0 ? 1 : -1;
        u.walkPhase += dt * 11;
      } else {
        const fg = (maxStep > 1 && state.td?.flowPortalTitan) ? state.td.flowPortalTitan : state.td?.flowPortal;
        const gx = Math.max(0, Math.min(state.cols - 1, ugx)), gy = Math.max(0, Math.min(state.rows - 1, ugy)), h0 = getHeight(state, gx, gy);
        const curD = fg ? fg[gy * state.cols + gx] : -1;
        if (curD > 0) {
          let bestD = curD, bx = gx, by = gy;
          for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]) {
            const nx = gx + dx, ny = gy + dy;
            if (nx >= 0 && nx < state.cols && ny >= 0 && ny < state.rows && state.land[ny][nx] && !state.rocks[ny][nx] && Math.abs(state.heights[ny][nx] - h0) <= maxStep) {
              const nd = fg[ny * state.cols + nx];
              if (nd >= 0 && nd < bestD && !(dx && dy && (!canStepHeight(state, gx, gy, nx, gy, maxStep) || !canStepHeight(state, gx, gy, gx, ny, maxStep)))) { bestD = nd; bx = nx; by = ny; }
            }
          }
          const tx = (bx + 0.5) * TILE, ty = (by + 0.5) * TILE, dx = tx - u.x, dy = ty - u.y, d = Math.hypot(dx, dy);
          if (d > 1) { u.x += (dx / d) * moveSpd * dt; u.y += (dy / d) * moveSpd * dt; if (Math.abs(dx - dy) > 0.5) u.facing = (dx - dy) >= 0 ? 1 : -1; u.walkPhase += dt * (u.inWater ? 6 : 11); }
        } else if (nearPt) {
          const dx = nearPt.x - u.x, dy = nearPt.y - u.y, d = Math.hypot(dx, dy) || 1;
          u.x += (dx / d) * moveSpd * dt; u.y += (dy / d) * moveSpd * dt;
          if (Math.abs(dx - dy) > 0.5) u.facing = (dx - dy) >= 0 ? 1 : -1;
          u.walkPhase += dt * (u.inWater ? 6 : 11);
        }
        clampGroundUnit(state, u, def, prevX, prevY, effR, maxStep);
      }
u._px = u.x; u._py = u.y;
      continue;
    }

    stepAltAttack(data, state, u, def, byOwn, haste, myBns, dt);

    if ((def.auraHeal || 0) > 0 && (u._auraT = (u._auraT || 0) + dt) >= 1) {
      u._auraT -= 1;
      const rad = def.auraRad || 110, hv = def.auraHeal;
      let healedAny = false;
      forEachUnitInRadius(state, u.x, u.y, rad, a => {
        if (a.owner === u.owner && a.hp > 0 && a.hp < a.maxHp) {
          const before = a.hp;
          a.hp = Math.min(a.maxHp, a.hp + hv);
          if (a.hp - before >= 1) { addHealNum(state, a, a.hp - before, false); healedAny = true; }
        }
      });
      if (healedAny) { addRing(state, u.x, u.y, rad / TILE, 'rgba(74,222,128,0.45)'); sfxAt(state, 'heal', u.x, u.y); }
    }

    let bsBusy = false;
    const isKnight = String(u.unitId).replace(/[_\s-]/g, '').toLowerCase() === 'dwarfknight';
    if (u.unitId === 'blacksmith' || (isKnight && (!u.order || u.order.type === 'patrol') && !findNearestEnemyUnit(state, u.x, u.y, 150, u.owner, true))) {
      const anchorB = u.order?.type === 'patrol' ? bById.get(u.order.bldgId) : null;
      const centerX = anchorB ? anchorB.x : u.x, centerY = anchorB ? anchorB.y : u.y;
      if ((u.workCd = (u.workCd || 0) - dt) <= 0 || isKnight) {
        let need = null;
        const ownB = byOwn[u.owner];
        if (ownB) {
          for (let bi = 0; bi < ownB.length; bi++) {
            const b = ownB[bi];
            if (Math.hypot(b.x - centerX, b.y - centerY) <= 155 && (b.hp < b.maxHp || b.oh < 50)) { need = b; break; }
          }
        }
        if (need) {
          const dist = Math.hypot(need.x - u.x, need.y - u.y);
          if (dist <= Math.max(need.w, need.h) * TILE * 0.5 + 32) {
            if (isKnight) bsBusy = true;
            if (u.workCd > 0) { /* cooling down */ }
            else if (need.hp < need.maxHp || need.oh < 50) {
              u.workCd = 0.85;
              if (need.hp < need.maxHp) {
                const before = need.hp;
                need.hp = Math.min(need.maxHp, need.hp + 16);
                if (need.hp - before >= 1) addHealNum(state, need, need.hp - before, true);
              }
              if (need.oh < 50) need.oh = Math.min(50, (need.oh || 0) + 15);
              addRing(state, need.x, need.y, Math.max(need.w, need.h) * 0.55, '#f5c451'); sfxAt(state, 'place', need.x, need.y);
            }
          } else {
            const dx = need.x - u.x, dy = need.y - u.y;
            u.x += (dx / dist) * moveSpd * dt; u.y += (dy / dist) * moveSpd * dt; u.facing = (dx - dy) >= 0 ? 1 : -1; u.walkPhase += dt * 9; bsBusy = true;
          }
        }
      }
    }

    const isIdleWorker = isWorker(data, state, u);
    let walkingToAutoProp = null;
    if (!bsBusy) {
      let tgt = null, isB = false, isProp = false, patrolGoal = null, movedByOrder = false;
      if (u.order) u.targetPropId = null;
      if (u.order?.dest) {
        const dest = u.order.dest, pb = u.order.type === 'patrol' ? bById.get(u.order.bldgId) : null;
        const near = pb ? (Math.max(pb.w, pb.h) * 0.5 + 2.4) * TILE + 2 * TILE : 12;
        if (Math.hypot(dest.x - u.x, dest.y - u.y) <= near) delete u.order.dest;
        else if (!def.flying && u.dmg > 0) {
          const block = propInWay(state, u, dest.x, dest.y, maxStep);
          if (block) { u.order = { type:'attackProp', id: block.id, then: u.order }; u.path = null; u.stallT = 0; }
        }
      }
      if (u.order && u.order.type === 'move') {
        const dx = u.order.x - u.x, dy = u.order.y - u.y, d = Math.hypot(dx, dy);
        if (d < 12) { u.order = null; u.stallT = 0; u.wanderX = u.x; u.wanderY = u.y; if (!u.homeId) { u.homeX = u.x; u.homeY = u.y; } }
        else {
          walkTo(state, u, def, u.order.x, u.order.y, moveSpd, maxStep, dt);
          if (Math.abs(dx - dy) > 1) u.facing = (dx - dy) >= 0 ? 1 : -1;
          u.walkPhase += dt * (u.inWater ? 6 : 11);
          clampGroundUnit(state, u, def, prevX, prevY, effR, maxStep);
          if (!def.flying && Math.hypot(u.x - prevX, u.y - prevY) < moveSpd * dt * 0.15) {
            u.stallT = (u.stallT || 0) + dt; if (u.stallT > 1.5) { u.order = null; u.stallT = 0; }
          } else u.stallT = 0;
          movedByOrder = true;
        }
      } else if (u.order && u.order.type === 'attack') {
        const f = uById.get(u.order.id) || bById.get(u.order.id);
        if (!f) u.order = null; else { tgt = f; isB = !!f.cardId; }
      } else if (u.order && u.order.type === 'attackProp') {
        const pr = propById.get(u.order.id);
        if (!pr || pr.hp <= 0) { u.order = u.order.then || null; u.path = null; } else { tgt = pr; isProp = true; }
      } else if (u.order && u.order.type === 'patrol') {
        const pb = bById.get(u.order.bldgId);
        if (!pb) u.order = null;
        else {
          const pRad = (Math.max(pb.w, pb.h) * 0.5 + 2.4) * TILE;
     if (!isIdleWorker && !u.patrolOh && Math.hypot(u.x - pb.x, u.y - pb.y) <= pRad + 2 * TILE) { u.patrolOh = true; u.oh = (u.oh || 0) + 25; }
          if (u.unitId !== 'blacksmith') {
            const cand = scanTarget(state, u, uById, pb.x, pb.y, Math.max(260, def.range), dt);
            if (cand) { tgt = cand; isB = false; }
          }
          if (!tgt) {
            const gx = pb.x + Math.cos(u.order.angle) * pRad, gy = pb.y + Math.sin(u.order.angle) * pRad;
            if (!def.flying && !canStepHeight(state, ugx, ugy, Math.floor(gx / TILE), Math.floor(gy / TILE), maxStep)) u.order.angle += dt * 3.5;
            else if (Math.hypot(gx - u.x, gy - u.y) < 42) u.order.angle += dt * (moveSpd / pRad);
            patrolGoal = { x: Math.max(TILE * 2, Math.min(state.ww - TILE * 2, pb.x + Math.cos(u.order.angle) * pRad)), y: Math.max(TILE * 2, Math.min(state.wh - TILE * 2, pb.y + Math.sin(u.order.angle) * pRad)) };
          }
        }
      }

      if (!movedByOrder && !tgt && !patrolGoal && u.unitId !== 'blacksmith') {
        const scanR = isIdleWorker ? 95 : Math.max((state.peaceful[u.owner] || isResting) ? 150 : 240, def.range);
        if (!isIdleWorker && u.dmg > 0 && tauntBldgs.length) {
          let wallBest = Infinity;
          for (const tb of tauntBldgs) if (foe(tb.b.owner, u.owner)) {
            const d = Math.hypot(tb.b.x - u.x, tb.b.y - u.y);
            if (d <= tb.tr && d < wallBest) { wallBest = d; tgt = tb.b; isB = true; }
          }
        }
        if (!tgt && u.dmg > 0) { tgt = scanTarget(state, u, uById, u.x, u.y, scanR, dt); if (tgt) isB = false; }
        if (!tgt && !isIdleWorker && !state.peaceful[u.owner] && !isResting && hasEnemyBldg[u.owner]) {
          tgt = scanEnemyBldg(state, u, bById, byOwn, u.x, u.y, def.range > 195 ? def.range + 40 : 195, dt);
          if (tgt) isB = true;
        }
        const harvest = harvestKind(u.unitId);
        if (!tgt && harvest) {
          if (u.targetPropId) {
            const curPr = propById.get(u.targetPropId);
            if (curPr && curPr.hp > 0) { tgt = curPr; isProp = true; }
            else u.targetPropId = null;
          }
          if (!tgt && (u.minerScanCd = (u.minerScanCd || 0) - dt) <= 0) {
            u.minerScanCd = 1.5;
            let bestPr = null, bestD2 = 1200 * 1200;
            for (const pr of state.props) {
              if (pr.kind !== harvest || pr.hp <= 0) continue;
              if (Math.abs(pr.x - u.x) >= 1200 || Math.abs(pr.y - u.y) >= 1200) continue;
              if (u.skipProps && (u.skipProps.get(pr.id) || 0) > state.time) continue;
              const dx = pr.x - u.x, dy = pr.y - u.y, d2 = dx * dx + dy * dy;
              if (d2 < bestD2 && canWalkToProp(state, u.x, u.y, pr)) { bestD2 = d2; bestPr = pr; }
            }
            if (bestPr) { u.targetPropId = bestPr.id; tgt = bestPr; isProp = true; u.minerStallT = 0; u.minerScanCd = 0; }
          }
        }
      }

      if (!movedByOrder) {
        if (tgt) {
          const dx = tgt.x - u.x, dy = tgt.y - u.y, dist = Math.hypot(dx, dy);
          if (Math.abs(dx - dy) > 1) u.facing = (dx - dy) >= 0 ? 1 : -1;
          const pad = isProp ? (TILE * 1.25) : (isB ? (Math.max(tgt.w, tgt.h) * TILE * 0.45) : unitRadius(data, tgt));
          const effRng = def.range * (def.range > 40 ? myBns.range : 1);
          if (dist <= effRng + pad) {
            u.minerStallT = 0;
            if (u.atkCd <= 0) {
              u.atkCd = def.cd; const dmg = u.dmg * (u.bannerTimer > 0 ? 1.45 : 1.0);
              if ((data.UNITS[u.unitId]?.range || 0) > 40) {
                sfxAt(state, def.splash ? 'boom' : 'bow', u.x, u.y);
                const pSz = def.projSize || (def.splash ? 7 : 5), pCol = def.projColor || (u.unitId === 'wyvern' ? '#fb923c' : (u.unitId === 'airship' ? '#f5c451' : (def.splash ? '#fb923c' : (u.owner === 1 ? '#67e8f9' : '#fda4af')))), pSpd = def.projSpd || (def.splash ? 245 : 350);
                const so = unitShotOrigin(u, def);
                state.projectiles.push({ owner:u.owner, x:so.x, y:so.y, pz:so.z, startZ:so.z, dist0:Math.hypot(tgt.x - so.x, tgt.y - so.y) || 1, target:tgt, tx:tgt.x, ty:tgt.y, isB, isProp, spd:pSpd, dmg, ap:def.ap, splash: isProp ? 0 : def.splash, sm:splashMult(def), color:pCol, pw:pSz, ph:def.splash ? pSz : Math.max(2, Math.round(pSz * 0.6)), attUnit:u, burnDps: def.burnDps || 0, burnDur: def.burnDur || 0, freeze: def.freeze || 0, chain: isProp ? 0 : (def.chain || 0), chainRange: def.chainRange || 130, chainMult: def.chainMult || 0.75 });
              } else if (isProp) {
                applyPropDmg(state, tgt, dmg, def.ap, u.owner, u, data);
              } else if (def.splash > 0) {
                if (u.unitId === 'kingdomdragon') addExplosion(state, tgt.x, tgt.y, Math.max(1.8, def.splash / TILE), def.projColor || '#38bdf8', 0, u.owner);
                else addRing(state, tgt.x, tgt.y, def.splash / TILE, '#fb923c', true, '#fb923c', 0.28);
                sfxAt(state, 'boom', tgt.x, tgt.y);
                forEachUnitInRadius(state, tgt.x, tgt.y, def.splash, e => { if (foe(e.owner, u.owner)) applyDmg(data, state, e, e === tgt ? dmg : dmg * splashMult(def), def.ap, false, u.owner, false, u); });
                for (const b of state.buildings) if (foe(b.owner, u.owner) && distToBldg(b, tgt.x, tgt.y) <= def.splash) applyDmg(data, state, b, b === tgt ? dmg : dmg * splashMult(def), def.ap, true, u.owner, false, u);
                if (def.chain > 0) triggerChainLightning(data, state, tgt, isB, dmg, u.owner, def.chain, def.chainRange || 130, def.chainMult || 0.75, def, u);
                unitCrater(data, state, def, tgt.x, tgt.y, u.owner);
              } else {
                if (u.unitId === 'kingdomdragon') { addExplosion(state, tgt.x, tgt.y, 1.8, def.projColor || '#38bdf8', 0, u.owner); sfxAt(state, 'boom', tgt.x, tgt.y); }
                applyDmg(data, state, tgt, dmg, def.ap, isB, u.owner, u.unitId !== 'kingdomdragon', u);
                if (def.chain > 0) triggerChainLightning(data, state, tgt, isB, dmg, u.owner, def.chain, def.chainRange || 130, def.chainMult || 0.75, def, u);
              }
            }
          } else {
            walkTo(state, u, def, tgt.x, tgt.y, moveSpd, maxStep, dt); u.walkPhase += dt * (u.inWater ? 6 : 11);
            if (isProp && u.targetPropId === tgt.id && !u.order) walkingToAutoProp = { tgt, nx: dx / dist, ny: dy / dist };
          }
        } else if (patrolGoal) {
          const dx = patrolGoal.x - u.x, dy = patrolGoal.y - u.y, d = Math.hypot(dx, dy);
          if (d > 4) { walkTo(state, u, def, patrolGoal.x, patrolGoal.y, moveSpd, maxStep, dt); if (Math.abs(dx - dy) > 0.5) u.facing = (dx - dy) >= 0 ? 1 : -1; u.walkPhase += dt * (u.inWater ? 6 : 11); }
        } else if (isIdleWorker || state.peaceful[u.owner] || isResting || nothingToMarchOn(state, u, def, maxStep, hasEnemyBldg, hasEnemyUnit)
          || (u.owner === 2 && !state.pvpMode && !hasEnemyBldg[2])) {
          const ax = isIdleWorker ? u.homeX : u.wanderX, ay = isIdleWorker ? u.homeY : u.wanderY;
          if ((u.wanderTimer -= dt) <= 0) { u.wanderTimer = 2 + Math.random() * 3; const rSpan = isIdleWorker ? (u.unitId === 'farmer' ? 95 : 240) : 70; u.wanderX = ax + (Math.random() - 0.5) * rSpan; u.wanderY = ay + (Math.random() - 0.5) * rSpan; }
          const dx = u.wanderX - u.x, dy = u.wanderY - u.y, d = Math.hypot(dx, dy);
          if (d > 8) { u.x += (dx / d) * moveSpd * 0.55 * dt; u.y += (dy / d) * moveSpd * 0.55 * dt; if (Math.abs(dx - dy) > 0.5) u.facing = (dx - dy) >= 0 ? 1 : -1; u.walkPhase += dt * 6; }
        } else if (def.flying) {
          let bestT = u.flyTgtId ? (u.flyTgtIsB ? bById.get(u.flyTgtId) : uById.get(u.flyTgtId)) : null;
          if (bestT && (bestT.hp <= 0 || !foe(bestT.owner, u.owner))) bestT = null;
          if (!bestT || (!u.flyTgtIsB && hasEnemyBldg[u.owner]) || (u.flyScanCd = (u.flyScanCd || 0) - dt) <= 0) {
            u.flyScanCd = 0.5;
            let bestD2 = Infinity;
            bestT = null;
            let foundB = false;
            for (let ow = 1; ow <= 3; ow++) {
              if (!foe(ow, u.owner)) continue;
              const list = byOwn[ow];
              for (let bi = 0; bi < list.length; bi++) {
                const b = list[bi], dx = b.x - u.x, dy = b.y - u.y, d2 = dx * dx + dy * dy;
                if (d2 < bestD2) { bestD2 = d2; bestT = b; foundB = true; }
              }
            }
            if (!bestT && hasEnemyUnit[u.owner]) {
              for (let ui2 = 0; ui2 < state.units.length; ui2++) {
                const e = state.units[ui2];
                if (e.hp > 0 && foe(e.owner, u.owner) && (e.owner !== 3 || e.isWave)) {
                  const dx = e.x - u.x, dy = e.y - u.y, d2 = dx * dx + dy * dy;
                  if (d2 < bestD2) { bestD2 = d2; bestT = e; }
                }
              }
            }
            u.flyTgtId = bestT ? bestT.id : null;
            u.flyTgtIsB = foundB;
          }
          if (!bestT && u.owner === 1 && state.td?.portals?.length) {
            let bestD2 = Infinity;
            for (const pt of state.td.portals) { const dx = pt.x - u.x, dy = pt.y - u.y, d2 = dx * dx + dy * dy; if (d2 < bestD2) { bestD2 = d2; bestT = pt; } }
          }
          if (bestT) { const dx = bestT.x - u.x, dy = bestT.y - u.y, d = Math.hypot(dx, dy); if (d > 1) { u.x += (dx / d) * moveSpd * dt; u.y += (dy / d) * moveSpd * dt; if (Math.abs(dx - dy) > 0.5) u.facing = (dx - dy) >= 0 ? 1 : -1; u.walkPhase += dt * 11; } }
        } else {
          const fg = (maxStep > 1 && state.flowTitan?.[u.owner]) ? state.flowTitan[u.owner] : state.flow[u.owner];
          const gx = Math.max(0, Math.min(state.cols - 1, ugx)), gy = Math.max(0, Math.min(state.rows - 1, ugy)), h0 = getHeight(state, gx, gy);
          const curD = fg ? fg[gy * state.cols + gx] : -1;
          if (curD > 0) {
            let bestD = curD, bx = gx, by = gy;
            for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]) {
              const nx = gx + dx, ny = gy + dy;
              if (nx >= 0 && nx < state.cols && ny >= 0 && ny < state.rows && state.land[ny][nx] && !state.rocks[ny][nx] && Math.abs(state.heights[ny][nx] - h0) <= maxStep) {
                const nd = fg[ny * state.cols + nx];
                if (nd >= 0 && nd < bestD && !(dx && dy && (!canStepHeight(state, gx, gy, nx, gy, maxStep) || !canStepHeight(state, gx, gy, gx, ny, maxStep)))) { bestD = nd; bx = nx; by = ny; }
              }
            }
            const tx = (bx + 0.5) * TILE, ty = (by + 0.5) * TILE, dx = tx - u.x, dy = ty - u.y, d = Math.hypot(dx, dy);
            if (d > 1) { u.x += (dx / d) * moveSpd * dt; u.y += (dy / d) * moveSpd * dt; if (Math.abs(dx - dy) > 0.5) u.facing = (dx - dy) >= 0 ? 1 : -1; u.walkPhase += dt * (u.inWater ? 6 : 11); }
            u.wanderX = u.x; u.wanderY = u.y;
          }
        }
      }
    }

    clampGroundUnit(state, u, def, prevX, prevY, effR, maxStep);
    if (!def.flying) unstick(u, prevX, prevY, moveSpd, dt);

    if (walkingToAutoProp) {
      if (Math.hypot(u.x - prevX, u.y - prevY) < moveSpd * dt * 0.15) {
        u.minerStallT = (u.minerStallT || 0) + dt;
        if (u.minerStallT > 0.5) {
          const blk = getPropAt(state, Math.floor((u.x + walkingToAutoProp.nx * 20) / TILE), Math.floor((u.y + walkingToAutoProp.ny * 20) / TILE));
          if (blk && blk.kind === harvestKind(u.unitId) && blk.id !== walkingToAutoProp.tgt.id && blk.hp > 0) {
            u.targetPropId = blk.id;
          } else {
            if (!u.skipProps) u.skipProps = new Map();
            u.skipProps.set(walkingToAutoProp.tgt.id, state.time + 6.0);
            u.targetPropId = null;
          }
          u.minerStallT = 0;
        }
      } else {
        u.minerStallT = 0;
      }
    }

    if (u.isBoss && u.owner === 3 && !u.retreating && !(u.charmTimer > 0)) {
      const fg = state.flowTitan?.[3] || state.flow[3] || state.flow[2];
      const cgx = Math.max(0, Math.min(state.cols - 1, Math.floor(u.x / TILE)));
      const cgy = Math.max(0, Math.min(state.rows - 1, Math.floor(u.y / TILE)));
      const noPath = !def.flying && fg && fg[cgy * state.cols + cgx] === -1;
      const moved = Math.hypot(u.x - prevX, u.y - prevY);
      if (!noPath && moved >= moveSpd * dt * 0.15) u.combatIdleT = 0;
      else u.combatIdleT = (u.combatIdleT || 0) + dt;
      if (u.combatIdleT >= 15) warpBoss(state, u);
    }

    u._px = u.x; u._py = u.y;
  }

  const push = (state.pushTick = ((state.pushTick || 0) + 1) % PUSH_EVERY) === 0;
  let markGridDirty = !push;
  if (push) {
    buildSpatialGrid(state);
    const sh = state.sh, uLen = state.units.length, radii = sc.radii, flies = sc.flies;
    radii.length = uLen; flies.length = uLen;
    let maxRad = 0;
    for (let i = 0; i < uLen; i++) {
      const u = state.units[i], r = unitRadius(data, u);
      radii[i] = r; flies[i] = !!unitDef(data, u)?.flying;
      if (r > maxRad) maxRad = r;
    }
    for (let i = 0; i < uLen; i++) {
      const a = state.units[i], defA = unitDef(data, a) || { r:9 }, rA = radii[i];
      const maxStepA = (defA.titan || a.isBoss) ? 3 : 1;
      const cx0 = Math.max(0, ((a.x - rA - maxRad - 9) / SH_CELL) | 0), cx1 = Math.min(sh.cols - 1, ((a.x + rA + maxRad + 9) / SH_CELL) | 0);
      const cy0 = Math.max(0, ((a.y - rA - maxRad - 9) / SH_CELL) | 0), cy1 = Math.min(sh.rows - 1, ((a.y + rA + maxRad + 9) / SH_CELL) | 0);
      for (let cy = cy0; cy <= cy1; cy++) {
        const rowOff = cy * sh.cols;
        for (let cx = cx0; cx <= cx1; cx++) {
          const bkt = sh.buckets[rowOff + cx];
          for (let k = 0; k < bkt.length; k++) {
            const b = bkt[k], j = b._shIdx;
            if (j <= i) continue;
            const rB = radii[j], m = rA + rB + 1;
            if (flies[i] !== flies[j] || Math.abs(b.x - a.x) >= m || Math.abs(b.y - a.y) >= m) continue;
            const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
            if (d2 > 0 && d2 < m * m) { const d = Math.sqrt(d2), p = (m - d) * 0.35, nx = dx / d, ny = dy / d; a.x -= nx * p; a.y -= ny * p; b.x += nx * p; b.y += ny * p; }
          }
        }
      }
      clampGroundUnit(state, a, defA, a._px ?? a.x, a._py ?? a.y, rA, maxStepA);
      a.x = Math.max(TILE, Math.min(state.ww - TILE, a.x)); a.y = Math.max(TILE, Math.min(state.wh - TILE, a.y));
    }
  } else {
    for (let i = 0; i < state.units.length; i++) {
      const a = state.units[i], defA = unitDef(data, a) || { r:9 }, rA = unitRadius(data, a);
      const maxStepA = (defA.titan || a.isBoss) ? 3 : 1;
      clampGroundUnit(state, a, defA, a._px ?? a.x, a._py ?? a.y, rA, maxStepA);
      a.x = Math.max(TILE, Math.min(state.ww - TILE, a.x)); a.y = Math.max(TILE, Math.min(state.wh - TILE, a.y));
    }
  }

  for (let i = state.projectiles.length - 1; i >= 0; i--) {
    const p = state.projectiles[i];
    if (p.target && p.target.hp > 0) { p.tx = p.target.x; p.ty = p.target.y; }
    const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy);
    if (d <= p.spd * dt + 4) {
      const kdBoom = p.attUnit?.unitId === 'kingdomdragon' && !p.isAlt;
      if (kdBoom) {
        addExplosion(state, p.tx, p.ty, Math.max(1.8, (p.splash || 50) / TILE), p.color || '#38bdf8', 0, p.owner);
        sfxAt(state, 'boom', p.tx, p.ty);
      }
      if (p.splash > 0) {
        if (!kdBoom) { addRing(state, p.tx, p.ty, p.splash / TILE, '#fb923c', true, '#fb923c', 0.28); sfxAt(state, 'boom', p.tx, p.ty); }
        forEachUnitInRadius(state, p.tx, p.ty, p.splash, e => {
          if (!foe(e.owner, p.owner)) return;
          applyDmg(data, state, e, e === p.target ? p.dmg : p.dmg * (p.sm ?? 1), p.ap, false, p.owner, false, p.attUnit, p.burnDps || 0, p.burnDur || 0);
          applyFreeze(e, p.freeze);
        });
        for (const b of state.buildings) if (foe(b.owner, p.owner) && distToBldg(b, p.tx, p.ty) <= p.splash) applyDmg(data, state, b, b === p.target ? p.dmg : p.dmg * (p.sm ?? 1), p.ap, true, p.owner, false, p.attUnit);
        if (p.chain > 0 && p.target && !p.isProp) triggerChainLightning(data, state, p.target, p.isB, p.dmg, p.owner, p.chain, p.chainRange || 130, p.chainMult || 0.75, p, p.attUnit || null);
        unitCrater(data, state, data.UNITS[p.attUnit?.unitId], p.tx, p.ty, p.owner);
      } else if (p.isProp) {
        if (p.target && p.target.hp > 0) applyPropDmg(state, p.target, p.dmg, p.ap, p.owner, p.attUnit, data);
      } else if (p.target && p.target.hp > 0 && foe(p.target.owner, p.owner)) {
        applyDmg(data, state, p.target, p.dmg, p.ap, p.isB, p.owner, true, p.attUnit, p.burnDps || 0, p.burnDur || 0);
        if (!p.isB) applyFreeze(p.target, p.freeze);
        if (p.chain > 0) triggerChainLightning(data, state, p.target, p.isB, p.dmg, p.owner, p.chain, p.chainRange || 130, p.chainMult || 0.75, p, p.attUnit || null);
      }
state.projectiles.splice(i, 1);
    } else {
      p.x += (dx / d) * p.spd * dt; p.y += (dy / d) * p.spd * dt;
      if (p.startZ > 0) p.pz = p.startZ * Math.min(1, Math.hypot(p.tx - p.x, p.ty - p.y) / (p.dist0 || 1));
      if (p.blind && !p.target && !(p.splash > 0)) {
        const hit = findNearestEnemyUnit(state, p.x, p.y, 16, p.owner, true);
        if (hit) {
          applyDmg(data, state, hit, p.dmg, p.ap, false, p.owner, true, p.attUnit, p.burnDps || 0, p.burnDur || 0);
          applyFreeze(hit, p.freeze);
          if (p.chain > 0) triggerChainLightning(data, state, hit, false, p.dmg, p.owner, p.chain, p.chainRange || 130, p.chainMult || 0.75, p, p.attUnit || null);
          state.projectiles.splice(i, 1);
        }
      }
    }
  }

  let deathPasses = 0, deckDirty = false;
  while (deathPasses++ < 6) {
    const dead = [];
    let write = 0;
    for (let i = 0; i < state.units.length; i++) {
      const u = state.units[i];
      if (u.hp <= 0) { state.selectedUnits.delete(u.id); dead.push(u); }
      else state.units[write++] = u;
    }
    if (!dead.length) break;
    state.units.length = write;
    markGridDirty = true;
    for (const u of dead) {
      if (u.graveCard) {
        const gc = u.graveCard, gps = state.p[gc.owner];
        if (gps && data.CARDS[gc.cardId]) {
          if (unitDef(data, u)?.soulbound && gps.hand.length < MAX_HAND) {
            addToHand(gps, gc.cardId);
            addRing(state, u.x, u.y, 1.4, '#67e8f9');
            addText(state, u.x, u.y, 'SOULBOUND!', '#67e8f9');
            if (gc.owner === state.myId) ui.onHudDirty?.();
          } else {
            gps.discardPile.push(gc.cardId);
          }
          if (gc.owner === state.myId) deckDirty = true;
        }
      }
      if ((u.owner === 1 || u.owner === 2) && state.faith) {
        state.faith[u.owner] = Math.max(0, state.faith[u.owner] - 1);
      }
      if (u.escapedPortal) continue;

      const def = unitDef(data, u);
      state.skelKills ||= { 1: 0, 2: 0 };
      for (const ow of [1, 2]) {
        const held = state.mapTowers.filter(t => t.bonus === 'skeleton' && t[`p${ow}`]).length;
        if (!held) continue;
        if (++state.skelKills[ow] >= SKEL_KILL_REQ) {
          state.skelKills[ow] -= SKEL_KILL_REQ;
          for (let k = 0; k < held; k++) spawnMonumentSkeleton(data, state, ow);
        }
      }

      if (u.isWave) {
        const g = Math.max(1, Math.round((u.isBoss ? 35 : (def?.titan ? 4 : 1)) * (bns[1]?.bounty || 1)));
        for (const ow of COOP ? [1, 2] : [1]) {
          state.gold[ow] += g;
          addResText(state, u.x, u.y, `+${g} Gold`, '#f5c451', ow);
        }
      } else if (u.owner === 3) {
        const killer = u.lastHitOwner || (u.aggroId ? (uById.get(u.aggroId)?.owner || 1) : 1);
        if (killer === 1 || killer === 2) {
          const g = Math.max(1, Math.round(80 * (bns[killer]?.bounty || 1)));
          state.gold[killer] += g;
          addResText(state, u.x, u.y, `+${g} Gold`, '#f5c451', killer);
        }
      const hList = def?._onDeaths || (def?.onDeath ? [{ type: def.onDeath, val: def.onDeathVal || 0, rad: def.onDeathRad || 130 }] : []);
        for (const odObj of hList) if (odObj.type === 'heal_killer' && (killer === 1 || killer === 2)) {
          const rad = odObj.rad || 130, hv = odObj.val || 40;
          forEachUnitInRadius(state, u.x, u.y, rad, f => {
            if (f.owner !== killer) return;
            const before = f.hp; f.hp = Math.min(f.maxHp, f.hp + hv);
            if (f.hp - before >= 1) addHealNum(state, f, f.hp - before, false);
          });
          addRing(state, u.x, u.y, rad / TILE, '#4ade80');
        }
      } else if (!COOP) {
        const k = u.owner === 1 ? 2 : 1;
        const g = Math.max(1, Math.round((def?.titan ? 3.5 : 1) * (bns[k]?.bounty || 1)));
        state.gold[k] += g;
        addResText(state, u.x, u.y, `+${g} Gold`, '#f5c451', k);
      }
      const odList = def?._onDeaths || (def?.onDeath ? [{ type: def.onDeath, val: def.onDeathVal || 0, rad: def.onDeathRad || 85 }] : []);
      for (const odObj of odList) {
        const od = odObj.type || '', odVal = odObj.val, odRad = odObj.rad;
        if (od === 'explode') {
          const rad = odRad || 85, dmg = odVal || 75;
          addRing(state, u.x, u.y, rad / TILE, '#fb923c', true, '#fb923c', 0.30); sfxAt(state, 'boom', u.x, u.y);
          forEachUnitInRadius(state, u.x, u.y, rad, e => { if (foe(e.owner, u.owner)) applyDmg(data, state, e, dmg, true, false, u.owner, false, null, def.burnDps || 0, def.burnDur || 0); });
          for (const b of state.buildings) if (foe(b.owner, u.owner) && distToBldg(b, u.x, u.y) <= rad) applyDmg(data, state, b, dmg, true, true, u.owner, false);
        } else if (od === 'heal_allies') {
          const rad = odRad || 120, hv = odVal || 40;
          addRing(state, u.x, u.y, rad / TILE, '#4ade80'); sfxAt(state, 'heal', u.x, u.y);
          forEachUnitInRadius(state, u.x, u.y, rad, f => {
            if (f.owner !== u.owner) return;
            const before = f.hp; f.hp = Math.min(f.maxHp, f.hp + hv);
            if (f.hp - before >= 1) addHealNum(state, f, f.hp - before, false);
          });
        } else if (od === 'freeze') {
          const rad = odRad || 100, dur = odVal || 3.5;
          addRing(state, u.x, u.y, rad / TILE, '#67e8f9', true, '#67e8f9', 0.30); sfxAt(state, 'frost', u.x, u.y);
          forEachUnitInRadius(state, u.x, u.y, rad, e => { if (foe(e.owner, u.owner)) e.slowTimer = Math.max(e.slowTimer, dur); });
        } else if (od === 'burn') {
          const rad = odRad || 100, dps = odVal || def.burnDps || 12, dur = def.burnDur || 4;
          addRing(state, u.x, u.y, rad / TILE, '#fb923c', true, '#fb923c', 0.28); sfxAt(state, 'boom', u.x, u.y);
          forEachUnitInRadius(state, u.x, u.y, rad, e => { if (foe(e.owner, u.owner)) applyBurn(state, e, dps, dur, u.owner); });
        } else if (od === 'transform' && def.transform) {
          const rad = odRad || 100;
          addExplosion(state, u.x, u.y, rad / TILE, '#4ade80', 1, u.owner); sfxAt(state, 'levelup', u.x, u.y);
          forEachUnitInRadius(state, u.x, u.y, rad, e => { transformUnit(data, state, e, def.transform); });
        } else if (od === 'charm' && (u.owner !== 3 || u.isWave)) {
          const rad = odRad || 100, dur = odVal || 5;
          addRing(state, u.x, u.y, rad / TILE, '#c084fc'); sfxAt(state, 'levelup', u.x, u.y);
          forEachUnitInRadius(state, u.x, u.y, rad, e => {
            if (e.hp <= 0 || !foe(e.owner, u.owner)) return;
            if (!(e.charmTimer > 0)) e.charmOrigOwner = e.owner;
            if (u.owner === 3 && !e.isWave) { e.isWave = true; e.charmWave = true; }
            e.owner = u.owner; e.charmTimer = dur;
            e.order = null; e.aggroId = null; e.scanId = null; e.bScanId = null; e.flyTgtId = null; e.targetPropId = null; e.stallT = 0; e.facing = e.owner === 1 ? 1 : -1;
            state.selectedUnits.delete(e.id);
          });
        } else if (od.startsWith('spawn:') && (u.owner === 1 || u.owner === 2)) {
          const [, rawId, rawCnt] = od.split(':').map(s => s.trim());
          const cnt = rawCnt ? Math.max(1, Math.round(Number(rawCnt) || 1)) : Math.max(1, Math.round(odVal || 1));
          if (rawId && data.UNITS[rawId]) { for (let n = 0; n < cnt; n++) spawnUnit(data, state, u.owner, rawId, u.x, u.y); addRing(state, u.x, u.y, 1.4, '#c4b5fd'); sfxAt(state, 'spawn', u.x, u.y); }
        }
      }
    }
  }
  if (markGridDirty) state.sh.dirty = true;

  let crystalsLost = 0;
  for (let i = state.buildings.length - 1; i >= 0; i--) if (state.buildings[i].hp <= 0) {
    const b = state.buildings[i]; if (!COOP) state.gold[b.owner === 1 ? 2 : 1] += 4;
    else if (b.owner === 3) { state.gold[1] += 4; state.gold[2] += 4; }
    addRing(state, b.x, b.y, 2.0, '#fb7185'); spawnDust(state, b.x, b.y); sfxAt(state, 'destroy', b.x, b.y);
    const hadCardBuff = !!getStructDef(data, b.cardId)?.buffCard;
    state.buildings.splice(i, 1); state.bldgVer = (state.bldgVer || 0) + 1; markFlowDirty(state, false);
    uncoverVeinsForBldg(state, b);
    if (b.graveCard) {
      const gc = b.graveCard, gps = state.p[gc.owner];
      if (gps && data.CARDS[gc.cardId]) {
        gps.discardPile.push(gc.cardId);
        if (gc.owner === state.myId) deckDirty = true;
      }
    }
    if (hadCardBuff && b.owner === state.myId) ui.onHudDirty?.();
    if (state.gameMode === 'defense' && b.cardId === 'crystal') crystalsLost++;
  }
  if (deckDirty) ui.onDeckDirty?.();
  for (let i = state.effects.length - 1; i >= 0; i--) if ((state.effects[i].t += dt) >= state.effects[i].dur) state.effects.splice(i, 1);
  for (let i = (state.pings?.length || 0) - 1; i >= 0; i--) if ((state.pings[i].t += dt) >= state.pings[i].dur) state.pings.splice(i, 1);

  if (state.gameMode === 'defense') {
    const crystalsLeft = state.buildings.filter(b => b.cardId === 'crystal').length;
    if (crystalsLeft === 0) {
      state.over = true;
      ui.onGameOver?.(false);
    } else {
      if (crystalsLost > 0 && state.td) {
        state.td.tier = 1;
        state.td.tierTimer = 0;
        for (const wu of state.units) {
          if (wu.isWave && wu.owner === 3) {
            wu.retreating = true;
            wu.order = null;
            wu.aggroId = null;
            wu.scanId = null;
            wu.combatIdleT = 0;
          }
        }
        state.projectiles = state.projectiles.filter(p => !p.attUnit?.isWave);
        state.td.antiStuckDmg = 25;
        state.td.antiStuckTick = 0;
        if (state.td.portals?.length) {
          state.td.flowPortal = buildPortalFlow(state, 1);
          state.td.flowPortalTitan = buildPortalFlow(state, 3);
          clearWaveStructures(state);
          state.td.phase = 'retreat';
          state.td.phaseTimer = 12.0;
        } else {
          clearWaveStructures(state);
          state.td.phase = 'rest';
          state.td.phaseTimer = 7.0;
        }
        markFlowDirty(state, true);
        spawnChestInView(state);
        ui.onTierUp?.(state.td.tier, true, crystalsLeft);
      }
      updateDefense(data, state, ui, dt);
    }
  } else {
    if (!state.pvpMode) updateAI(data, state, ui, dt);
    const p1C = state.buildings.filter(b => b.owner === 1).length, p2C = state.buildings.filter(b => b.owner === 2).length;
    const p2Out = p2C === 0; // on Peaceful too: the win shows, and the CPU still rebuilds
    // once the CPU is beaten the match stays open, so nothing else can end it
    if (!state.won && (p1C === 0 || p2Out)) {
      const won = (state.myId === 1 ? p2Out : p1C === 0);
      if (won && !state.pvpMode) state.won = true;
      else state.over = true;
      ui.onGameOver?.(won);
    }
  }
}
// orbiting orbs: each ring can hit the same enemy once every half second
function stepOrbits(data, state, dt) {
  const now = (state.orbClock = (state.orbClock || 0) + dt);
  for (const u of state.units) {
    if (!u.ups?.length || u.hp <= 0 || u.landed === false) continue;
    (unitDef(data, u)?._orbits || []).forEach((o, r) => {
      const hits = (u._orbHit ||= new Map()), spin = now * (r % 2 ? -3 : 3);
      for (let i = 0; i < o.n; i++) {
        const a = spin + i * Math.PI * 2 / o.n, x = u.x + Math.cos(a) * o.rad, y = u.y + Math.sin(a) * o.rad;
        forEachUnitInRadius(state, x, y, o.size / 2 + 7, e => {
          const key = `${r}:${e.id}`;
          if (e.hp <= 0 || !foe(u.owner, e.owner) || now - (hits.get(key) ?? -9) < 0.5) return;
          hits.set(key, now);
          applyDmg(data, state, e, o.dmg, false, false, u.owner, false, u, o.burn, o.burn ? 3 : 0);
        });
      }
    });
  }
}

// boomerangs: always thrown, aimed at the closest enemy in range if there is one, hitting each enemy once out and once back
function stepBooms(data, state) {
  const now = state.orbClock || 0, byId = new Map();
  for (const u of state.units) {
    if (!u.ups?.length || u.hp <= 0 || u.landed === false) continue;
    byId.set(u.id, u);
    (unitDef(data, u)?._booms || []).forEach((o, i) => {
      const next = (u._boomNext ||= {});
      if (now < (next[i] || 0)) return;
      let target = null, best = Infinity;
      forEachUnitInRadius(state, u.x, u.y, o.range, e => {
        const d = Math.hypot(e.x - u.x, e.y - u.y);
        if (foe(u.owner, e.owner) && d < best) { best = d; target = e; }
      });
      next[i] = now + o.cd;
      // with nothing in range it still throws, in a random direction
      const aim = target ? Math.atan2(target.y - u.y, target.x - u.x) : Math.random() * Math.PI * 2;
      for (let j = 0; j < o.n; j++) {
        const a = aim + (j - (o.n - 1) / 2) * 0.5;
        (state.booms ||= []).push({ uid:u.id, o, a, born:now });
        if (state.pvpMode === 'host' && state.netEvents.length < 40) state.netEvents.push({ t:'boom', u:u.id, o, a });
      }
    });
  }
  state.booms = (state.booms || []).filter(b => {
    const u = byId.get(b.uid);
    if (!u || now - b.born >= 1.1) return false;
    const p = boomPos(b, u, now), leg = p.k < 0.5 ? 0 : 1, hits = (b.hit ||= new Set());
    forEachUnitInRadius(state, p.x, p.y, b.o.size / 2 + 7, e => {
      const key = `${e.id}:${leg}`;
      if (e.hp <= 0 || !foe(u.owner, e.owner) || hits.has(key)) return;
      hits.add(key);
      applyDmg(data, state, e, b.o.dmg, false, false, u.owner, false, u);
    });
    return true;
  });
}
