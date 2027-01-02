// pvp.js — Binary Unit Packing & Host/Guest PvP Synchronization
import { TILE, TOWER_DEFS, SHARDS } from './data.js';
import {
  addArrows, addBeam, addBolt, addLaser, addPelt, addDmgNum, addExplosion, addHealNum, addResText, addPing, addRing, addText, applyCrater, applyFlood, applyRaise,
  burnCardAtBldg, buyShopCard, demolishBuilding, flattenFootprint, getUnitTotemMult, giveCardToHand, killPropById,
  playHandCard, removeFromHand, reorderHandCard, rerollShopCards, sfxAt, spawnDust
} from './sim.js';
import { packUps, unpackUps, choose } from './upgrades.js';
import { castEarth, moveEarth, shiftBlocks } from './earth.js';
import { castGem, moveGem, setRallyPoint } from './sim.js';

function packUnitsB64(data, units) {
  const buf = new Uint8Array(units.length * 15), dv = new DataView(buf.buffer);
  for (let i = 0, o = 0; i < units.length; i++, o += 15) {
    const u = units[i];
    dv.setUint32(o, u.id >>> 0, true);
    dv.setUint16(o + 4, Math.max(0, Math.min(65535, Math.round(u.x))), true);
    dv.setUint16(o + 6, Math.max(0, Math.min(65535, Math.round(u.y))), true);
    dv.setUint16(o + 8, Math.max(0, Math.min(65535, Math.round(u.hp))), true);
    buf[o + 10] = data.UNIT_IDX[u.unitId] || 0;
    buf[o + 11] = Math.min(65535, Math.max(0, Math.round(u.oh || 0))) & 255;
    buf[o + 14] = Math.min(65535, Math.max(0, Math.round(u.oh || 0))) >> 8;
    buf[o + 12] = (u.owner & 3) | (u.facing > 0 ? 4 : 0) | (u.inWater ? 8 : 0) |
      (u.order?.type === 'patrol' ? 16 : 0) | (u.bannerTimer > 0 ? 32 : 0) |
      (u.slowTimer > 0 ? 64 : 0) | (u.burnTimer > 0 ? 128 : 0);
    const dropping = u.dropT !== undefined && u.dropT < u.dropDur;
    buf[o + 13] = (u.charmTimer > 0 ? 1 : 0) | (u.onRoad ? 2 : 0) | (dropping ? 4 : 0) | (u.rallyTimer > 0 ? 8 : 0) | (u.isWave ? 16 : 0) | (u.isBoss ? 32 : 0);
  }
  let bin = '';
  for (let i = 0; i < buf.length; i += 8192) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 8192));
  return btoa(bin);
}

export function sendHostSnapshot(data, state, forceReliable = false) {
  if (!window.NET) return;
  const me = 2, p2 = state.p[me]; // the guest's side (shared in co-op)
  const hasCrit = forceReliable || state.netEvents.some(e => ['boom','draw','chest','dust','crater','raise','flood','flat','propKill','pads','tier'].includes(e.t));
  window.NET.send({
    type: 'SNAP', seed: state.seed, mapType: state.mapType, time: state.time, bns: state.bonuses, p2Peace: state.peaceful[me], st1: state.styles?.[1] || '',
    hv: state.coop && state.view ? { x:Math.round(state.view.x), y:Math.round(state.view.y), w:Math.round(state.view.w), h:Math.round(state.view.h) } : undefined,
    td: state.coop ? (({ wave, tier, phase, phaseTimer, waveDur, portals }) => ({ wave, tier, phase, phaseTimer, waveDur, portals }))(state.td) : undefined,
    b: state.buildings.map(b => [b.id, b.owner, data.BLDG_IDX[b.cardId] ?? b.cardId, b.gx, b.gy, b.w, b.h, b.lvl, Math.round(b.hp), b.maxHp, Math.round(b.oh || 0), +(b.timer.toFixed(2)), +((b.cardTimer || 0).toFixed(2)), b.rot ? 1 : 0, b.isWave ? 1 : 0, b.rallyPoint ? [Math.round(b.rallyPoint.x), Math.round(b.rallyPoint.y), b.rallyPoint.bldgId || 0] : 0]),
    ub: packUnitsB64(data, state.units),
    pr: state.projectiles.map(p => [Math.round(p.x), Math.round(p.y), p.splash ? 1 : 0, p.color, p.pw || 5, p.ph || 3, Math.round(p.pz || 0)]),
    ch: state.chests.map(c => [c.id, Math.round(c.x), Math.round(c.y)]),
    tw: state.mapTowers.map(t => [t.p1 ? 1 : 0, t.p2 ? 1 : 0, t.bonus]),
    dp: [...state.destroyedProps],
    g: state.gold[me], inc: state.income[me], wh: state.wheat[me], whi: state.wheatInc[me],
    st: state.stone[me], sti: state.stoneInc[me], lb: state.lumber[me], lbi: state.lumberInc[me], fd: state.food[me], fdi: state.foodInc[me], gm: state.gem[me], gmi: state.gemInc[me], fa: state.faith[me], fai: state.faithInc[me], sl: state.steel[me], sli: state.steelInc[me], gu: p2.gemsUsed || 0, tb: state.towerBonus[me], kg: state.kingdom?.[me] || 0,
    p2: { h:p2.hand, hl:p2.hl || 0, la:p2.la || 0, dc:p2.drawPile.length, ds:p2.discardPile.length, dl:[...p2.drawPile].sort(), xl:p2.discardPile, dt:p2.drawTimer, gb:p2.gemsBanked || 0, sh:p2.shop, jt:p2.jit, rt:p2.rerollTier || 0 },
    shd: SHARDS.map(t => [state[`${t}shard`]?.[me] || 0, state[`${t}shardInc`]?.[me] || 0]), gst: state.gems?.[me] || [], gfl: state.gemFloat?.[me] || null, er: state.earth?.[me] || [],
    up: packUps(data, state),
    ev: state.netEvents, over: state.over ? (state.coop || state.buildings.some(b => b.owner === 1) ? 1 : 2) : 0
  }, !hasCrit);
  state.netEvents = [];
}

export function applyGuestSnapshot(data, state, ui, m, isDragging) {
  if (m.seed !== undefined && state.seed !== m.seed) { ui.onReseedGuest?.(m.seed, m.mapType); return; }
  const me = state.myId;
  state.time = m.time;
  if (m.td) Object.assign(state.td, m.td);
  if (m.hv) (state.views ||= {})[1] = m.hv;
  if (m.bns) state.bonuses = m.bns;
  if (m.p2Peace !== undefined) state.peaceful[me] = m.p2Peace;
  if (m.st1 !== undefined) {
    (state.styles ||= { 1: '', 2: '' })[1] = m.st1;
    window.ART?.setPlayerStyles?.(state.styles);
  }

  const oldBldgs = new Map(state.buildings.map(b => [b.id, b])), isWarm = state.time > 0.5 && oldBldgs.size > 0;
  state.buildings = m.b.map(([id, owner, cRef, gx, gy, w, h, lvl, hp, maxHp, oh, timer, cardTimer, rot, isWave, rp]) => {
    const cardId = typeof cRef === 'number' ? (data.BLDG_LIST[cRef] || 'barracks') : cRef, prev = oldBldgs.get(id);
    return {
      id, owner, cardId, gx, gy, w, h, isWave: !!isWave, rot: rot ? 1 : 0, x:(gx + w / 2) * TILE, y:(gy + h / 2) * TILE,
      lvl, hp, maxHp, oh, timer, cardTimer: cardTimer || 0,
      rallyPoint: rp ? { x:rp[0], y:rp[1], bldgId:rp[2] || null } : null,
      dropT: prev ? prev.dropT : (isWarm ? 0 : 1), dropDur: 0.28, landed: prev ? prev.landed : !isWarm
    };
  });
  state.bldgVer = (state.bldgVer || 0) + 1;

  for (const v of state.veins) {
    const nowCovered = state.buildings.some(b => b.gx <= v.gx + v.w - 1 && b.gx + b.w - 1 >= v.gx && b.gy <= v.gy + v.h - 1 && b.gy + b.h - 1 >= v.gy);
    if (!!v.covered !== nowCovered) {
      v.covered = nowCovered;
      window.ART?.invalidateArea?.(v.gx, v.gy, v.gx + v.w, v.gy + v.h);
    }
  }

  if (Array.isArray(m.dp)) {
    for (const pid of m.dp) if (!state.destroyedProps.has(pid)) killPropById(state, pid, 0, false, false);
  }

  const oldMap = new Map(state.units.map(u => [u.id, u]));
  if (m.ub) {
    const bin = atob(m.ub), buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    const dv = new DataView(buf.buffer), count = (buf.length / 15) | 0, nextU = new Array(count);
    for (let i = 0, o = 0; i < count; i++, o += 15) {
      const id = dv.getUint32(o, true), x = dv.getUint16(o + 4, true), y = dv.getUint16(o + 6, true), hp = dv.getUint16(o + 8, true);
      const unitId = data.UNIT_LIST[buf[o + 10]] || 'militia', oh = buf[o + 11] | (buf[o + 14] << 8), f1 = buf[o + 12], f2 = buf[o + 13];
      const owner = f1 & 3, def = data.UNITS[unitId] || { hp:60, dmg:10, armor:0 };
      const tMult = getUnitTotemMult(data, state, owner, unitId);
      const maxHp = Math.max(hp, Math.round(def.hp * (def.worker ? 1 : (state.bonuses[owner]?.hpMult || 1)) * tMult), state.coop ? oldMap.get(id)?.maxHp || 0 : 0), prev = oldMap.get(id);
      const hostDropping = !!(f2 & 4);
      const dropT = prev ? prev.dropT : (hostDropping ? 0 : 1);
      const landed = prev ? prev.landed : !hostDropping;
      const snap = !prev || Math.hypot(x - prev.x, y - prev.y) > 180;
      nextU[i] = {
        id, owner, unitId, x: snap ? x : prev.x, y: snap ? y : prev.y, tx: x, ty: y,
        hp, maxHp, oh, facing: (f1 & 4) ? 1 : -1, inWater: !!(f1 & 8), dmg: def.dmg, armor: def.armor + (def.worker ? 0 : (state.bonuses[owner]?.armor || 0)),
        bannerTimer: (f1 & 32) ? 1 : 0, slowTimer: (f1 & 64) ? 1 : 0, burnTimer: (f1 & 128) ? 1 : 0, charmTimer: (f2 & 1) ? 1 : 0, onRoad: !!(f2 & 2), rallyTimer: (f2 & 8) ? 1 : 0,
        order: (f1 & 16) ? { type:'patrol' } : null, walkPhase: prev ? prev.walkPhase : Math.random() * 6,
        dropT, dropDur: 0.28, landed, isWave: !!(f2 & 16), isBoss: !!(f2 & 32)
      };
    }
    state.units = nextU;
  }

  unpackUps(state, m.up);
  state.projectiles = m.pr.map(([x, y, splash, color, pw, ph, pz]) => ({ x, y, splash, color, pw: pw || 5, ph: ph || 3, pz: pz || 0 }));
  state.chests = m.ch.map(([id, x, y]) => ({ id, x, y }));
  m.tw.forEach(([p1, p2, bonus], i) => {
    const mt = state.mapTowers[i];
    if (mt) { mt.p1 = !!p1; mt.p2 = !!p2; if (bonus && mt.bonus !== bonus) { mt.bonus = bonus; mt.name = TOWER_DEFS[bonus].name; mt.desc = TOWER_DEFS[bonus].desc; } }
  });
  state.gold[me] = m.g; state.income[me] = m.inc;
  if (m.wh !== undefined) { state.wheat[me] = m.wh; state.wheatInc[me] = m.whi || 0; }
  if (m.st !== undefined) { state.stone[me] = m.st; state.stoneInc[me] = m.sti || 0; }
  if (m.lb !== undefined) { state.lumber[me] = m.lb; state.lumberInc[me] = m.lbi || 0; }
  state.towerBonus[me] = m.tb; (state.kingdom ||= { 1: 0, 2: 0 })[me] = m.kg || 0;
  state.food[me] = m.fd || 0; state.foodInc[me] = m.fdi || 0; state.gem[me] = m.gm || 0; state.gemInc[me] = m.gmi || 0; state.p[me].gemsUsed = m.gu || 0;
  state.faith[me] = Math.max(0, m.fa || 0); state.faithInc[me] = m.fai || 0; state.steel[me] = m.sl || 0; state.steelInc[me] = m.sli || 0;

  m.shd?.forEach(([have, rate], i) => {
    const key = `${SHARDS[i]}shard`;
    (state[key] ||= { 1: 0, 2: 0 })[me] = have; (state[`${key}Inc`] ||= { 1: 0, 2: 0 })[me] = rate;
  });
  if (m.gst && !state.gemDrag) (state.gems ||= { 1: [], 2: [] })[me] = m.gst;
  if (m.gfl !== undefined) (state.gemFloat ||= { 1: null, 2: null })[me] = m.gfl;

  if (m.er && !state.earthDrag) (state.earth ||= { 1: [], 2: [] })[me] = m.er;

  const p2 = state.p[me];
  const nextRt = m.p2.rt || 0;
  const handChanged = JSON.stringify(p2.hand) !== JSON.stringify(m.p2.h) || JSON.stringify(p2.shop) !== JSON.stringify(m.p2.sh) || (p2.rerollTier || 0) !== nextRt || JSON.stringify(p2.jit) !== JSON.stringify(m.p2.jt);
  if (!isDragging || m.p2.h.length !== p2.hand.length) p2.hand = m.p2.h;
  if (p2.hand === m.p2.h) { p2.hl = m.p2.hl; p2.la = m.p2.la; }
  p2.drawCount = m.p2.dc; p2.discCount = m.p2.ds; p2.viewDraw = m.p2.dl; p2.viewDisc = m.p2.xl; p2.drawTimer = m.p2.dt; p2.gemsBanked = m.p2.gb || 0; p2.shop = m.p2.sh; p2.jit = m.p2.jt; p2.rerollTier = nextRt;
  if (handChanged && !isDragging) ui.onHudDirty?.();

  for (const ev of m.ev) {
    if (ev.t === 'tier') ui.onTierUp?.(...ev.a);
    else if (ev.t === 'wclear') ui.onWaveClear?.(ev.w);
    else if (ev.t === 'ping') {
      addPing(state, ev.ow, ev.x, ev.y, false);
      addRing(state, ev.x, ev.y, 2.2, '#a78bfa', false, 'rgba(167,139,250,0.28)', 0.65);
      ui.onSfxUI?.('order');
    }
    else if (ev.t === 'pads') {
      for (let i = 0; i < ev.c.length; i += 2) {
        const x = ev.c[i], y = ev.c[i + 1];
        state.land[y][x] = true; state.water[y][x] = false; state.roads[y][x] = false; state.heights[y][x] = 2; state.depths[y][x] = 2;
        window.ART?.invalidateArea?.(x - 2, y - 2, x + 3, y + 3);
      }
    }
    else if (ev.t === 'dmg') addDmgNum(state, { x:ev.x, y:ev.y, owner:ev.own }, ev.v, ev.isB, false, !!ev.cr, ev.z ?? null);
    else if (ev.t === 'kg') ui.onKingdom?.(ev.m);
    else if (ev.t === 'heal') addHealNum(state, { x:ev.x, y:ev.y }, ev.v, ev.isB, false, ev.z ?? null);
    else if (ev.t === 'ring') addRing(state, ev.x, ev.y, ev.r, ev.col, false, ev.f || null, ev.d || 0.45);
    else if (ev.t === 'boom') addExplosion(state, ev.x, ev.y, ev.r, ev.col, ev.sh, ev.own, false);
    else if (ev.t === 'arrows') addArrows(state, ev.x, ev.y, ev.r, false);
    else if (ev.t === 'pelt') addPelt(state, ev.x, ev.y, ev.r, ev.col, false);
    else if (ev.t === 'bolt') addBolt(state, ev.x1, ev.y1, ev.x2, ev.y2, ev.col, false);
    else if (ev.t === 'beam') addBeam(state, ev.x, ev.y, ev.col, ev.c2, ev.h, ev.w, ev.d, false);
    else if (ev.t === 'laser') addLaser(state, ev.x, ev.y, ev.col, ev.c2, ev.d, false);
    else if (ev.t === 'crater') applyCrater(data, state, ev.x, ev.y, ev.r, ev.lv || 1, false, 0, !!ev.nh);
    else if (ev.t === 'raise') applyRaise(state, ev.x, ev.y, ev.r, ev.lv || 1, false);
    else if (ev.t === 'earth') shiftBlocks(state, ev.blocks, ev.d, false);
    else if (ev.t === 'flood') applyFlood(data, state, ev.x, ev.y, ev.r, false);
    else if (ev.t === 'flat') flattenFootprint(state, ev.gx, ev.gy, ev.w, ev.h, ev.z, false);
    else if (ev.t === 'propKill') killPropById(state, ev.id, 0, false, true);
    else if (ev.t === 'txt') addText(state, ev.x, ev.y, ev.s, ev.col, false);
    else if (ev.t === 'shot') (state.shots ||= []).push({ ...ev.s, born:performance.now() / 1000 });
    else if (ev.t === 'boom') (state.booms ||= []).push({ uid:ev.u, o:ev.o, a:ev.a, born:performance.now() / 1000 });
    else if (ev.t === 'rtxt') addResText(state, ev.x, ev.y, ev.s, ev.col, state.myId, ev.oy || 0, false);
    else if (ev.t === 'dust') spawnDust(state, ev.x, ev.y, false, ev.c ?? 7, ev.s ?? 7);
    else if (ev.t === 'sfx') sfxAt(state, ev.k, ev.x, ev.y, false);
    else if (ev.t === 'draw') { ui.onDrawAnim?.(ev.id, !!ev.f); ui.onSfxUI?.('draw'); }
    else if (ev.t === 'chest') ui.onChestOpen?.(ev.choices);
  }
  if (m.over && !state.over) {
    state.over = true;
    ui.onGameOver?.(m.over === 2);
  }
}

export function handleHostAction(data, state, ui, msg) {
  const me = 2, p2 = state.p[me];
  if (msg.type === 'DEPLOY') {
    const idx = p2.hand[msg.idx] === msg.id ? msg.idx : p2.hand.indexOf(msg.id);
    if (idx !== -1) {
      if (!playHandCard(data, state, ui, me, idx, msg.wx, msg.wy, msg.gx ?? null, msg.gy ?? null, msg.rot ? 1 : 0)) {
        addText(state, msg.wx, msg.wy, 'Blocked!', '#fb7185');
      }
    }
    sendHostSnapshot(data, state, true);
  } else if (msg.type === 'UPGRADE') {
    choose(data, state, me, msg.id, msg.uid);
    sendHostSnapshot(data, state, true);
  } else if (msg.type === 'DEMOLISH') {
    demolishBuilding(data, state, ui, me, msg.id);
    sendHostSnapshot(data, state, true);
  } else if (msg.type === 'RALLY') {
    setRallyPoint(data, state, me, msg.id, msg.point);
    sendHostSnapshot(data, state, true);
  } else if (msg.type === 'BURN_CARD') {
    const idx = p2.hand[msg.idx] === msg.id ? msg.idx : p2.hand.indexOf(msg.id);
    if (idx !== -1) burnCardAtBldg(data, state, ui, me, idx, msg.bldgId);
    sendHostSnapshot(data, state, true);
  } else if (msg.type === 'REORDER') {
    const from = (msg.id && p2.hand[msg.from] !== msg.id) ? p2.hand.indexOf(msg.id) : msg.from;
    reorderHandCard(state, me, from, msg.to);
    sendHostSnapshot(data, state, true);
  } else if (msg.type === 'CYCLE') {
    const idx = (msg.id && p2.hand[msg.idx] !== msg.id) ? p2.hand.indexOf(msg.id) : msg.idx;
    if (idx >= 0 && idx < p2.hand.length) p2.discardPile.push(removeFromHand(p2, idx));
    sendHostSnapshot(data, state, true);
  } else if (msg.type === 'GEM_ORDER') {
    moveGem(state, me, msg.from, msg.to);
    sendHostSnapshot(data, state, true);
  } else if (msg.type === 'GEM') {
    if (!castGem(data, state, ui, me, msg.gem, msg.wx, msg.wy, msg.idx)) addText(state, msg.wx, msg.wy, 'Blocked!', '#fb7185');
    sendHostSnapshot(data, state, true);
  } else if (msg.type === 'EARTH_ORDER') {
    moveEarth(state, me, msg.from, msg.to);
    sendHostSnapshot(data, state, true);
  } else if (msg.type === 'EARTH') {
    if (!castEarth(state, me, msg.kind, msg.wx, msg.wy, msg.rot, msg.idx)) addText(state, msg.wx, msg.wy, 'Blocked!', '#fb7185');
    sendHostSnapshot(data, state, true);
  } else if (msg.type === 'BUY') {
    buyShopCard(data, state, ui, me, msg.idx);
    sendHostSnapshot(data, state, true);
  } else if (msg.type === 'REROLL') {
    rerollShopCards(data, state, ui, me);
    sendHostSnapshot(data, state, true);
  } else if (msg.type === 'ORDER') {
    const set = new Set(msg.ids); let idx = 0, total = set.size || 1;
    for (const u of state.units) if (u.owner === me && set.has(u.id)) {
      if (msg.patrolId) { u.order = { type:'patrol', bldgId:msg.patrolId, angle:(idx++ / total) * Math.PI * 2 }; }
      else if (msg.propId) u.order = { type:'attackProp', id:msg.propId };
      else u.order = msg.tgtId ? { type:'attack', id:msg.tgtId } : { type:'move', x:msg.x + (Math.random() - 0.5) * 16, y:msg.y + (Math.random() - 0.5) * 16 };
    }
  } else if (msg.type === 'CHEST_PICK') {
    if (msg.id && p2.pendingChest?.includes(msg.id)) giveCardToHand(data, state, ui, me, msg.id);
    p2.pendingChest = null; sendHostSnapshot(data, state, true);
  } else if (msg.type === 'PEACE') state.peaceful[me] = !!msg.val;
  else if (msg.type === 'VIEW' && msg.v) (state.views ||= {})[me] = msg.v;
  else if (msg.type === 'HAND_PREF') p2.preferLeft = !!msg.left;
  else if (msg.type === 'STYLE') {
    (state.styles ||= { 1: '', 2: '' })[me] = String(msg.s || '');
    window.ART?.setPlayerStyles?.(state.styles);
  } else if (msg.type === 'PING_POS') {
    addPing(state, me, msg.x, msg.y, false);
    addRing(state, msg.x, msg.y, 2.2, '#a78bfa', false, 'rgba(167,139,250,0.28)', 0.65);
    ui.onSfxUI?.('order');
  }
}