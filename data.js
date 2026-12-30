// data.js — Constants, CSV Parsing & Game Data Registry
export const TILE = 20;
export const SOFT_HAND = 9;
export const MAX_HAND = 15;
export const DRAW_INT = 7.0;
export const MAX_HEIGHT = 8;
export const REROLL_BASE = 1;

export const FAITH_MAX = 100;
export const RES_INFO = { gold:['Gold','#f5c451'], wheat:['Wheat','#fde047'], stone:['Stone','#cbd5e1'], lumber:['Lumber','#a3e635'], food:['Apples','#f87171'], gem:['Prisms','#e879f9'], faith:['Faith','#fef08a'], steel:['Steel','#94a3b8'], fireshard:['Fire Shards','#fb923c'], iceshard:['Ice Shards','#67e8f9'], lightningshard:['Lightning Shards','#facc15'], watershard:['Water Shards','#3b82f6'] };
export const SHARDS = ['fire', 'ice', 'lightning', 'water'];
const shardIncome = r => Object.fromEntries(SHARDS.map(t => [`${t}shardIncome`, numVal(colVal(r, `${t}shard`, `${t}Shard`, `${t[0].toUpperCase()}${t.slice(1)}Shard`, `${t}shardIncome`), 0)]));
export const RES_ALIAS = { wood:'lumber', apple:'food', apples:'food', gems:'gem', prism:'gem', prisms:'gem', fireshards:'fireshard', iceshards:'iceshard', lightningshards:'lightningshard', watershards:'watershard' };
// "gold:50|wood:10" -> { gold:50, lumber:10 }
function parseGain(v) {
  const out = {};
  for (const part of String(v || '').toLowerCase().split(/[+|;,]/)) {
    const [name, amt] = part.split(':').map(s => s.trim());
    const key = RES_ALIAS[name] || name, n = Number(amt);
    if (RES_INFO[key] && amt && Number.isFinite(n) && n) out[key] = (out[key] || 0) + n;
    else if (part.trim()) console.warn('Ignored gain entry:', part);
  }
  return out;
}

export const TOWER_DEFS = {
  dmg:      { name:'War Obelisk',      desc:'+5% Damage for all troops.' },
  gold:     { name:'Gilded Monolith',  desc:'+10% Gold Production.' },
  skeleton: { name:'Ossuary Spire',    desc:'Spawns a Skeleton every 5s and every 5 unit deaths.' },
  shop:     { name:'Merchant Obelisk', desc:'+1 Card Shop Slot.' },
  chicken:  { name:'Poultry Pillar',   desc:'Your Chickens have 10× HP and 10× DMG.' },
  regen:    { name:'Vitality Shrine',  desc:'Regenerates +3 HP/s on all your units & buildings.' },
  draw:     { name:'Scholar Altar',    desc:'+5% Faster Timed Card Draw.' },
  overheal: { name:'Aegis Totem',      desc:'New troops spawn with +15 Shield (SHD).' },
  thorns:   { name:'Bramble Stone',    desc:'Buildings reflect 20% melee damage.' },
  earth:    { name:'Earthshaper Stone', desc:'Grants a Raise or Crater gem every 20 seconds.' },
  goblin:   { name:'Goblin King Monument', desc:'Spawns a Goblin every 12s.' }
};

export const AI_PROFILES = {
  chill:  { startGold:50, baseInc:0.45, econMult:0.75, drawInt:6.7, playInt:2.6, shopInt:7.0, startTower:false, minXFrac:0.58 },
  easy:   { startGold:60, baseInc:0.50, econMult:0.80, drawInt:6.7, playInt:2.4, shopInt:6.5, startTower:false, minXFrac:0.54 },
  normal: { startGold:75, baseInc:0.60, econMult:0.95, drawInt:6.7, playInt:1.8, shopInt:5.0, startTower:false, minXFrac:0.46 },
  hard:   { startGold:95, baseInc:0.75, econMult:1.15, drawInt:5.8, playInt:1.3, shopInt:3.5, startTower:true,  minXFrac:0.32 }
};

export const PROP_DEFS = {
  tree1: { kind:'tree', name:'Ancient Pine',    hp:90,  armor:0, lumber:8, stone:0 },
  tree2: { kind:'tree', name:'Elder Oak',       hp:95,  armor:0, lumber:9, stone:0 },
  rock1: { kind:'rock', name:'Granite Boulder', hp:160, armor:4, lumber:0, stone:10 },
  rock2: { kind:'rock', name:'Basalt Outcrop',  hp:175, armor:5, lumber:0, stone:12 },
  ruin1: { kind:'ruin', name:'Shattered Pillar',hp:200, armor:4, lumber:0, stone:14 },
  ruin2: { kind:'ruin', name:'Mossy Ruins',     hp:215, armor:5, lumber:0, stone:16 }
};

const hasVal = (v) => v !== undefined && v !== null && v !== '';
const colVal = (r, ...keys) => { for (const k of keys) if (hasVal(r[k])) return r[k]; return ''; };
const numVal = (v, def = 0) => (!hasVal(v) || Number.isNaN(Number(v))) ? def : Number(v);
const boolVal = (v) => ['1', 'true', 'yes', 'y'].includes(String(v || '').trim().toLowerCase());
const parseDmgTarget = (v) => {
  const s = String(v || '').trim().toLowerCase();
  if (s === 'unit' || s === 'units') return 'units';
  if (s === 'building' || s === 'buildings' || s === 'structure' || s === 'structures') return 'buildings';
  return 'all';
};

// Per-second unit production: the gain column plus the older shard and Faith columns
function unitGain(r) {
  const out = parseGain(r.gain);
  const add = (res, v) => { if (v) out[res] = (out[res] || 0) + v; };
  for (const t of SHARDS) add(`${t}shard`, Math.max(0, shardIncome(r)[`${t}shardIncome`]));
  add('faith', Math.max(0, numVal(colVal(r, 'Faith', 'faith', 'faithIncome'), 0)));
  return out;
}

import { instanceCards } from './upgrades.js';

export function parseCSV(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const rows = []; let row = [], val = '', inQ = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQ) {
      if (ch === '"') { if (clean[i + 1] === '"') { val += '"'; i++; } else inQ = false; }
      else val += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(val); val = ''; }
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(val);
      if (row.some(cell => cell.trim() !== '')) rows.push(row);
      row = []; val = '';
    } else val += ch;
  }
  if (val !== '' || row.length > 0) { row.push(val); if (row.some(cell => cell.trim() !== '')) rows.push(row); }
  if (rows.length < 2) return [];
  const headers = rows[0].map(h => h.trim());
  return rows.slice(1).map(r => { const obj = {}; headers.forEach((h, idx) => { if (h) obj[h] = (r[idx] ?? '').trim(); }); return obj; });
}

export function parseSpellEffects(card) {
  const raw = card.spellEffect || (
    card.id === 'pot_of_greed' ? 'draw' :
    card.id === 'repair' ? 'repair' :
    card.id === 'chronomancer' ? 'chrono' :
    card.id === 'banner' ? 'buff' :
    (card.raiseVal > 0 || card.craterVal > 0 || card.drawCount > 0 || card.transform || card.gain || (card.kind === 'spell' && card.unit)) ? '' : 'damage'
  );
  const effs = new Map();
  for (const part of String(raw).toLowerCase().split(/[+|]/)) {
    const p = part.trim();
    if (!p) continue;
    const [name, arg] = p.split(':').map(s => s.trim());
    effs.set(name, hasVal(arg) && !Number.isNaN(Number(arg)) ? Number(arg) : null);
  }
  if (card.craterVal > 0 && !effs.has('crater')) effs.set('crater', card.craterVal);
  if (card.raiseVal > 0 && !effs.has('raise')) effs.set('raise', card.raiseVal);
  if (card.transform && !effs.has('transform')) effs.set('transform', null);
  if (card.drawCount > 0 && !effs.has('draw')) effs.set('draw', card.drawCount);
  if (card.gain && !effs.has('gain')) effs.set('gain', null);
  if (card.kind === 'spell' && card.unit && !effs.has('spawn') && !effs.has('summon')) effs.set('spawn', null);
  return effs;
}

export async function loadGameData() {
  const [uRes, cRes, sRes] = await Promise.all([
    fetch('data/units.csv', { cache:'no-store' }),
    fetch('data/cards.csv', { cache:'no-store' }),
    fetch('data/structures.csv', { cache:'no-store' }).catch(() => ({ ok:false }))
  ]);
  if (!uRes.ok || !cRes.ok) throw new Error('Failed to load data/units.csv or data/cards.csv');
  const [uText, cText, sText] = await Promise.all([uRes.text(), cRes.text(), sRes.ok ? sRes.text() : Promise.resolve('')]);

  const uRows = parseCSV(uText), sRows = sText ? parseCSV(sText) : [], cRows = parseCSV(cText);
  const UNITS = {}, UNIT_NAMES = {}, STRUCTURES = {}, CARDS = {};
  const STARTER_DECK = [], SHOP_WEIGHTS = [], CHEST_POOL = [];

  for (const r of uRows) {
    if (!r.id) continue;
    UNITS[r.id] = {
      cls: r.cls || 'swarm', hp: numVal(r.hp, 60), dmg: numVal(r.dmg, 10), armor: numVal(r.armor, 0),
      ap: boolVal(r.ap), lifelink: Math.max(0, numVal(parseFloat(colVal(r, 'lifelink', 'Lifelink')), 0)), spd: numVal(r.spd, 55), range: numVal(r.range, 24), cd: Math.max(0.1, numVal(r.cd, 1.0)),
      splash: numVal(r.splash, 0), splashDmg: r.splashDmg ? numVal(r.splashDmg, null) : null, r: numVal(r.r, 9), sz: numVal(r.sz, 22), flying: boolVal(r.flying),
      titan: boolVal(r.titan), worker: boolVal(r.worker), vehicle: hasVal(r.vehicle) ? boolVal(r.vehicle) : (r.id === 'airship' || r.id === 'catapult'), wild: boolVal(r.wild), sprite: r.sprite || r.id,
      projColor: r.projColor || '', projSize: numVal(r.projSize, 0), projSpd: numVal(r.projSpd, 0),
      transform: String(r.transform || '').trim(),
      rally: numVal(r.rally, 0), rallyDur: numVal(r.rallyDur, 8), // Rally radius (0 = none) and speed seconds
      spawnDmg: numVal(colVal(r, 'spawndmg', 'spawnDmg', 'spawn_dmg'), 0),
      spawnDmgRad: numVal(colVal(r, 'spawndmgRad', 'spawnDmgRad', 'spawndmgrad', 'spawndmgradius', 'spawnDmgRadius', 'spawn_dmg_rad'), 0),
      spawnDmgTarget: parseDmgTarget(colVal(r, 'spawndmgTarget', 'spawnDmgTarget', 'spawndmgtarget', 'spawn_dmg_target', 'spawndmgHit', 'spawnDmgHit')),
      onDeath: r.onDeath || (r.id === 'dryad' ? 'heal_killer' : ''),
      onDeathVal: numVal(r.onDeathVal, r.id === 'dryad' ? 40 : 0),
      onDeathRad: numVal(r.onDeathRad, r.id === 'dryad' ? 130 : 85),
      burnDps: numVal(r.burnDps, 0), burnDur: numVal(r.burnDur, 0), freeze: numVal(r.freeze, 0),
      chain: numVal(r.chain, 0), chainRange: numVal(r.chainRange, 130), chainMult: numVal(r.chainMult, 0.75),
      gain: unitGain(r), // { resource: amount per second }
      summonGain: parseGain(colVal(r, 'summonGain', 'summongain')), // paid once when the unit appears
      crater: Math.max(0, numVal(colVal(r, 'crater', 'Crater'), 0)), // levels dug by each splash hit
      altDmg: numVal(r.altDmg, 0), altCd: numVal(r.altCd, 0), altRange: numVal(r.altRange, 0),
      altSplash: numVal(r.altSplash, 0), altAp: boolVal(r.altAp), altColor: r.altColor || '',
      altSize: numVal(r.altSize, 0), altSpd: numVal(r.altSpd, 0),
      altBurnDps: numVal(r.altBurnDps, 0), altBurnDur: numVal(r.altBurnDur, 0),
      altFreeze: numVal(r.altFreeze, 0), altChain: numVal(r.altChain, 0),
      altMode: String(r.altMode || '').trim().toLowerCase(),
      mobTier: numVal(r.mobTier, 0), mobWeight: numVal(r.mobWeight, 10), mobBoss: boolVal(r.mobBoss)
    };
    UNIT_NAMES[r.id] = r.name || r.id;
  }

  for (const r of sRows) {
    if (!r.id) continue;
    const spCard = r.spawnCard || '';
    const cIv = hasVal(r.cardInterval) ? Math.max(0.5, numVal(r.cardInterval, 10))
      : (spCard ? (hasVal(r.interval) && !r.unit ? Math.max(0.5, numVal(r.interval, 10)) : 12) : 0);
    const rawBuffUnits = String(colVal(r, 'buffUnits', 'buffUnit') || '').toLowerCase().split(/[+|,\s]+/).map(s => s.trim()).filter(Boolean);
    const rawBuffUnitPct = numVal(colVal(r, 'buffUnitPct', 'buffUnitMult'), 0);
    const isGT = r.id === 'goblin_totem' || r.id === 'goblintotem';
    STRUCTURES[r.id] = {
      // Endless wave structures, same columns as units.csv
      mobTier: numVal(r.mobTier, 0), mobWeight: numVal(r.mobWeight, 10),
      ...shardIncome(r), id: r.id, name: r.name || r.id, bType: r.bType || 'support', w: numVal(r.w, 2), h: numVal(r.h, 2), hp: numVal(r.hp, 200),
      income: numVal(r.income, 0), wheatIncome: numVal(r.wheatIncome, 0), stoneIncome: numVal(r.stoneIncome, 0),
      foodIncome: numVal(colVal(r, 'food', 'Food', 'foodIncome'), 0),
      gemIncome: numVal(colVal(r, 'gem', 'Gem', 'gemIncome'), 0),
      faithIncome: numVal(colVal(r, 'Faith', 'faith', 'faithIncome'), 0),
      steelIncome: numVal(colVal(r, 'Steel', 'steel', 'steelIncome'), 0),
      lumberIncome: numVal(colVal(r, 'lumber', 'Lumber', 'wood', 'Wood', 'lumberIncome', 'woodIncome'), 0),
      drawSpd: numVal(r.drawSpd, 0), opDrawSlow: numVal(r.opDrawSlow, 0),
      unit: r.unit || '', count: Math.max(1, Math.floor(numVal(r.count, 1))),
      interval: hasVal(r.interval) ? Math.max(0.5, numVal(r.interval, 8.0)) : 0,
      spawnCard: spCard, cardCount: Math.max(1, Math.floor(numVal(r.cardCount, 1))), cardInterval: cIv,
      cardBurner: boolVal(r.cardBurner),
      buffCard: r.buffCard || '', buffCardDmg: numVal(r.buffCardDmg, 0), buffCardRad: numVal(r.buffCardRad, 0),
      buffUnits: rawBuffUnits.length ? rawBuffUnits : (isGT ? ['goblin', 'goblinking', 'goblinraider'] : []),
      buffUnitPct: rawBuffUnitPct || (isGT ? 3 : 0),
      range: numVal(r.range, 0), dmg: numVal(r.dmg, 0), cd: Math.max(0.1, numVal(r.cd, 1.0)), splash: numVal(r.splash, 0), splashDmg: r.splashDmg ? numVal(r.splashDmg, null) : null,
      healPerSec: numVal(r.healPerSec, 0), healRadius: numVal(r.healRadius, 120),
      adjGold: numVal(r.adjGold, 0), adjDmg: numVal(r.adjDmg, 0), adjArmor: numVal(r.adjArmor, 0), adjSpawn: numVal(r.adjSpawn, 0),
      tauntRadius: numVal(r.tauntRadius, 0), veinHalf: boolVal(r.veinHalf),
      workerUnit: r.workerUnit || '', workerCount: Math.max(1, Math.floor(numVal(r.workerCount, 1))),
      sprite: r.sprite || r.id, projColor: r.projColor || '', projSize: numVal(r.projSize, 0), projSpd: numVal(r.projSpd, 0),
      burnDps: numVal(r.burnDps, 0), burnDur: numVal(r.burnDur, 0), freeze: numVal(r.freeze, 0),
      chain: numVal(r.chain, 0), chainRange: numVal(r.chainRange, 130), chainMult: numVal(r.chainMult, 0.75)
    };
  }

  for (const r of cRows) {
    if (!r.id) continue;
    const kind = r.kind || 'unit', structId = r.structure || r.id;
    const sDef = kind === 'building' ? STRUCTURES[structId] : null;
    const tagList = String(r.tags || '').toLowerCase().split(/[+|,\s]+/).map(s => s.trim()).filter(Boolean);
    const card = { id: r.id, name: r.name || sDef?.name || r.id, kind, bType: r.bType || sDef?.bType || kind, cost: numVal(r.cost, 50), desc: r.desc || '' };
    if (kind === 'building') card.structure = structId;
    if (hasVal(r.w)) card.w = numVal(r.w, 2); else if (sDef) card.w = sDef.w;
    if (hasVal(r.h)) card.h = numVal(r.h, 2); else if (sDef) card.h = sDef.h;
    if (hasVal(r.hp)) card.hp = numVal(r.hp, 200); else if (sDef) card.hp = sDef.hp;
    if (hasVal(r.income)) card.income = numVal(r.income, 0); else if (sDef && sDef.income) card.income = sDef.income;
    if (hasVal(r.unit)) card.unit = r.unit; else if (sDef && sDef.unit) card.unit = sDef.unit;
    if (hasVal(r.count)) card.count = Math.max(1, Math.floor(numVal(r.count, 1))); else if (sDef && sDef.unit) card.count = sDef.count;
    if (hasVal(r.interval)) card.interval = Math.max(0.5, numVal(r.interval, 8.0)); else if (sDef && sDef.interval) card.interval = sDef.interval;
    if (hasVal(r.spawnCard)) card.spawnCard = r.spawnCard; else if (sDef && sDef.spawnCard) card.spawnCard = sDef.spawnCard;
    if (hasVal(r.cardCount)) card.cardCount = Math.max(1, Math.floor(numVal(r.cardCount, 1))); else if (sDef && sDef.spawnCard) card.cardCount = sDef.cardCount;
    if (hasVal(r.cardInterval)) card.cardInterval = Math.max(0.5, numVal(r.cardInterval, 10)); else if (sDef && sDef.cardInterval) card.cardInterval = sDef.cardInterval;
    if (boolVal(r.cardBurner)) card.cardBurner = true; else if (sDef && sDef.cardBurner) card.cardBurner = true;
    if (hasVal(r.buffCard)) card.buffCard = r.buffCard; else if (sDef && sDef.buffCard) card.buffCard = sDef.buffCard;
    if (hasVal(r.buffCardDmg)) card.buffCardDmg = numVal(r.buffCardDmg, 0); else if (sDef && sDef.buffCardDmg) card.buffCardDmg = sDef.buffCardDmg;
    if (hasVal(r.buffCardRad)) card.buffCardRad = numVal(r.buffCardRad, 0); else if (sDef && sDef.buffCardRad) card.buffCardRad = sDef.buffCardRad;
    const rawBuffUnits = String(colVal(r, 'buffUnits', 'buffUnit') || '').toLowerCase().split(/[+|,\s]+/).map(s => s.trim()).filter(Boolean);
    const rawBuffUnitPct = numVal(colVal(r, 'buffUnitPct', 'buffUnitMult'), 0);
    const isGT = structId === 'goblin_totem' || structId === 'goblintotem';
    if (rawBuffUnits.length) card.buffUnits = rawBuffUnits;
    else if (sDef?.buffUnits?.length) card.buffUnits = sDef.buffUnits;
    else if (isGT) card.buffUnits = ['goblin', 'goblinking', 'goblinraider'];
    if (rawBuffUnitPct) card.buffUnitPct = rawBuffUnitPct;
    else if (sDef?.buffUnitPct) card.buffUnitPct = sDef.buffUnitPct;
    else if (isGT) card.buffUnitPct = 3;
    if (hasVal(r.range)) card.range = numVal(r.range, 0); else if (sDef && sDef.range) card.range = sDef.range;
    if (hasVal(r.dmg)) card.dmg = numVal(r.dmg, 0); else if (sDef && sDef.dmg) card.dmg = sDef.dmg;
    const sdVal = colVal(r, 'spawndmg', 'spawnDmg', 'spawn_dmg');
    if (hasVal(sdVal)) card.spawnDmg = numVal(sdVal, 0);
    const sdrVal = colVal(r, 'spawndmgRad', 'spawnDmgRad', 'spawndmgrad', 'spawndmgradius', 'spawnDmgRadius', 'spawn_dmg_rad');
    if (hasVal(sdrVal)) card.spawnDmgRad = numVal(sdrVal, 0);
    const sdtVal = colVal(r, 'spawndmgTarget', 'spawnDmgTarget', 'spawndmgtarget', 'spawn_dmg_target', 'spawndmgHit', 'spawnDmgHit');
    if (hasVal(sdtVal)) card.spawnDmgTarget = parseDmgTarget(sdtVal);
    if (hasVal(r.cd)) card.cd = Math.max(0.1, numVal(r.cd, 1.0)); else if (sDef && sDef.range) card.cd = sDef.cd;
    if (hasVal(r.splash)) card.splash = numVal(r.splash, 0); else if (sDef && sDef.splash) card.splash = sDef.splash;
    if (hasVal(r.radius)) card.radius = numVal(r.radius, 80);
    if (hasVal(r.dur)) card.dur = numVal(r.dur, 0);
    if (hasVal(r.heal)) card.heal = numVal(r.heal, 0);
    if (hasVal(r.freeze)) card.freeze = numVal(r.freeze, 0);
    if (hasVal(r.drawCount)) card.drawCount = Math.max(1, Math.floor(numVal(r.drawCount, 2)));
    const gain = parseGain(r.gain);
    if (Object.keys(gain).length) card.gain = gain;
    if (hasVal(r.spellEffect)) card.spellEffect = r.spellEffect;
    if (hasVal(r.transform)) card.transform = String(r.transform).trim();
    if (hasVal(r.burnDps)) card.burnDps = numVal(r.burnDps, 0);
    if (hasVal(r.burnDur)) card.burnDur = numVal(r.burnDur, 0);
    if (hasVal(r.chain)) card.chain = numVal(r.chain, 0); else if (sDef && sDef.chain) card.chain = sDef.chain;
    if (hasVal(r.chainRange)) card.chainRange = numVal(r.chainRange, 130); else if (sDef && sDef.chainRange) card.chainRange = sDef.chainRange;
    if (hasVal(r.chainMult)) card.chainMult = numVal(r.chainMult, 0.75); else if (sDef && sDef.chainMult) card.chainMult = sDef.chainMult;
    if (boolVal(r.titan)) card.titan = true;
    if (boolVal(r.rare)) card.rare = true;
    card.rarity = r.rarity || '';
    // explosion overrides from cards.csv; a blank cell keeps the default
    if (hasVal(r.boom)) card.boom = boolVal(r.boom);
    if (hasVal(r.boomSize)) card.boomSize = Math.max(0.1, numVal(r.boomSize, 1));
    if (hasVal(r.boomColor)) card.boomColor = r.boomColor;
    if (hasVal(r.boomShake)) card.boomShake = Math.max(0, numVal(r.boomShake, 0));
    if (boolVal(r.exhaust) || tagList.includes('exhaust')) card.exhaust = true;

    const baseLevels = numVal(r.levels ?? r.heightLevels ?? r.terraVal, 0);
    const craterVal = hasVal(r.crater) ? (boolVal(r.crater) ? 1 : numVal(r.crater, 0)) : numVal(r.craterLevels, 0);
    const raiseVal  = hasVal(r.raise)  ? (boolVal(r.raise)  ? 1 : numVal(r.raise, 0))  : numVal(r.raiseLevels, 0);
    if (craterVal > 0) card.craterVal = Math.max(1, Math.round(craterVal));
    if (raiseVal > 0) card.raiseVal = Math.max(1, Math.round(raiseVal));
    if (baseLevels > 0) card.levels = Math.max(1, Math.round(baseLevels));
    const parsedEffs = parseSpellEffects(card);
    if (parsedEffs.has('crater') && !card.craterVal) card.craterVal = Math.max(1, Math.round(parsedEffs.get('crater') ?? card.levels ?? 1));
    if (parsedEffs.has('raise') && !card.raiseVal) card.raiseVal = Math.max(1, Math.round(parsedEffs.get('raise') ?? card.levels ?? 1));

    card.sprite = r.sprite || sDef?.sprite || (card.kind === 'unit' && card.unit ? (UNITS[card.unit]?.sprite || card.unit) : card.id);
    CARDS[card.id] = card;

    if (kind === 'building' && !STRUCTURES[structId]) {
      const sc = card.spawnCard || '';
      const scIv = card.cardInterval || (sc ? (card.interval && !card.unit ? card.interval : 12) : 0);
      STRUCTURES[structId] = {
        ...shardIncome(r), id: structId, name: card.name, bType: card.bType, w: card.w || 2, h: card.h || 2, hp: card.hp || 200,
        income: card.income || 0, wheatIncome: numVal(r.wheatIncome, structId === 'farm' ? 0.8 : (structId === 'estate' ? 2.0 : 0)),
        stoneIncome: numVal(r.stoneIncome, structId === 'quarry' ? 1.6 : 0),
        foodIncome: numVal(colVal(r, 'food', 'Food', 'foodIncome'), 0),
        gemIncome: numVal(colVal(r, 'gem', 'Gem', 'gemIncome'), 0),
        faithIncome: numVal(colVal(r, 'Faith', 'faith', 'faithIncome'), 0),
        steelIncome: numVal(colVal(r, 'Steel', 'steel', 'steelIncome'), 0),
        lumberIncome: numVal(colVal(r, 'lumber', 'Lumber', 'wood', 'Wood', 'lumberIncome', 'woodIncome'), 0),
        drawSpd: numVal(r.drawSpd, 0), opDrawSlow: numVal(r.opDrawSlow, 0),
        unit: card.unit || '', count: card.count || 1, interval: card.interval || 0,
        spawnCard: sc, cardCount: card.cardCount || 1, cardInterval: scIv, cardBurner: !!card.cardBurner,
        buffCard: card.buffCard || '', buffCardDmg: card.buffCardDmg || 0, buffCardRad: card.buffCardRad || 0,
        buffUnits: card.buffUnits || [], buffUnitPct: card.buffUnitPct || 0,
        range: card.range || 0, dmg: card.dmg || 0, cd: card.cd || 1.0, splash: card.splash || 0,
        healPerSec: structId === 'sanctum' ? 20 : (structId === 'shrine' ? 11 : 0),
        healRadius: structId === 'sanctum' ? 155 : 120,
        adjGold: structId === 'windmill' ? 0.45 : 0, adjDmg: structId === 'sanctum' ? 0.35 : (structId === 'forge' ? 0.30 : 0),
        adjArmor: structId === 'forge' ? 2 : 0, adjSpawn: structId === 'clockwork' ? 0.35 : 0,
        tauntRadius: structId === 'wall' ? 135 : 0, veinHalf: structId === 'mine',
        workerUnit: r.workerUnit || (structId === 'forge' ? 'blacksmith' : (structId === 'quarry' ? 'miner' : ((structId === 'farm' || structId === 'estate') ? 'farmer' : ''))),
        workerCount: r.workerUnit ? Math.max(1, Math.floor(numVal(r.workerCount, 1))) : (structId === 'forge' ? 1 : (structId === 'quarry' ? 2 : 3)), sprite: card.sprite,
        projColor: r.projColor || '', projSize: numVal(r.projSize, 0), projSpd: numVal(r.projSpd, 0),
        burnDps: numVal(r.burnDps, 0), burnDur: numVal(r.burnDur, 0), freeze: numVal(r.freeze, 0),
        chain: numVal(r.chain, 0), chainRange: numVal(r.chainRange, 130), chainMult: numVal(r.chainMult, 0.75)
      };
    }
    const target = kind === 'building' ? STRUCTURES[structId] : (kind === 'unit' ? UNITS[card.unit] : null);
    if (target) for (const k of ['burnDps', 'burnDur', 'freeze', 'chain', 'chainRange', 'chainMult']) {
      if (hasVal(r[k])) target[k] = numVal(r[k], target[k]);
    }
    const sq = Math.max(0, Math.floor(numVal(r.starterQty, 0)));
    for (let i = 0; i < sq; i++) STARTER_DECK.push(card.id);
    if (sq > 0) card.starter = true;
    const sw = numVal(r.shopWeight, 0);
    if (sw > 0) SHOP_WEIGHTS.push([card.id, sw]);
    if (boolVal(r.chest)) CHEST_POOL.push(card.id);
  }

  if (!STRUCTURES.crystal) {
    STRUCTURES.crystal = {
      id:'crystal', name:'Crown Crystal', bType:'support', w:7, h:7, hp:3000,
      income:0, wheatIncome:0, stoneIncome:0, foodIncome:0, gemIncome:0, faithIncome:0, steelIncome:0, lumberIncome:0,
      drawSpd:0, opDrawSlow:0,
      unit:'', count:1, interval:0, spawnCard:'', cardCount:1, cardInterval:0, cardBurner:false,
      buffCard:'', buffCardDmg:0, buffCardRad:0, buffUnits:[], buffUnitPct:0,
      range:0, dmg:0, cd:1, splash:0, healPerSec:0, healRadius:0,
      adjGold:0, adjDmg:0, adjArmor:0, adjSpawn:0, tauntRadius:0, veinHalf:false,
      workerUnit:'', workerCount:0, sprite:'crystal', projColor:'', projSize:0, projSpd:0,
      burnDps:0, burnDur:0, chain:0, chainRange:130, chainMult:0.75
    };
  }

  for (const r of cRows) if (CARDS[r.id]) { CARDS[r.id].ripples = Math.floor(numVal(r.ripples, 0)); CARDS[r.id].arrows = boolVal(r.arrows); CARDS[r.id].pelt = String(r.pelt || '').trim() || (r.id === 'applebarrage' ? '#FF596D' : ''); }

  const UNIT_LIST = Object.keys(UNITS), UNIT_IDX = Object.fromEntries(UNIT_LIST.map((k, i) => [k, i]));
  const BLDG_LIST = Object.keys(STRUCTURES), BLDG_IDX = Object.fromEntries(BLDG_LIST.map((k, i) => [k, i]));
  if (window.ART?.registerSprites) {
    window.ART.registerSprites([...Object.values(UNITS).map(u => u.sprite), ...Object.values(STRUCTURES).map(s => s.sprite), ...Object.values(CARDS).map(c => c.sprite)]);
  }

  // gem type -> spell card in cards.csv, matched on id or name ("Fire Gem", firegem, fire_gem...)
  const norm = v => String(v || '').toLowerCase().replace(/[^a-z]/g, '');
  const GEM_CARDS = Object.fromEntries(SHARDS.map(t => {
    const card = Object.values(CARDS).find(c => norm(c.id) === `${t}gem` || norm(c.name) === `${t}gem`);
    if (!card) console.warn(`No ${t}gem card in cards.csv; that gem cannot be cast.`);
    return [t, card?.id || null];
  }));

  const UPGRADES = {};
  const upRes = await fetch('data/upgrades.csv', { cache:'no-store' }).catch(() => null);
  for (const r of upRes?.ok ? parseCSV(await upRes.text()) : []) {
    if (!r.id) continue;
    UPGRADES[r.id] = { ...r, rarity: r.rarity.toLowerCase(), weight: numVal(r.weight, 5), excludes: String(r.excludes || '').split('|').filter(Boolean),
      mods: String(r.mods || '').split('|').map(m => { const i = m.indexOf(':'); return i < 0 ? [] : [m.slice(0, i).trim(), m.slice(i + 1).trim()]; }).filter(m => m.length === 2 && m[0]) };
  }
  return { UPGRADES, GEM_CARDS, UNITS, UNIT_NAMES, STRUCTURES, CARDS: instanceCards(CARDS), STARTER_DECK, SHOP_WEIGHTS, CHEST_POOL, UNIT_LIST, UNIT_IDX, BLDG_LIST, BLDG_IDX };
}