// upgrades.js — per-card-copy upgrades: card instances, picks, stats and the pick tray
import { shotSets } from './abilities.js';
import { RES_INFO, RES_ALIAS, FAITH_MAX } from './data.js';
export const RARITY = { common:'#cbd5e1', rare:'#60a5fa', epic:'#c084fc', legendary:'#f5c451' };
const base = id => String(id).split('#')[0];

// "militia#k3f9a" resolves to the militia card without appearing in Object.keys
export const instanceCards = cards => new Proxy(cards, {
  get: (t, k) => t[k] ?? (typeof k === 'string' && k.includes('#') ? t[base(k)] : undefined)
});
export const mintCard = (data, id) => data.CARDS[base(id)]?.kind === 'unit' ? `${base(id)}#${Math.random().toString(36).slice(2, 8)}` : id;

const ALT_MAP = {
  altDmg:'dmg', altCd:'cd', altRange:'range', altSplash:'splash', altAp:'ap',
  altColor:'color', altSize:'size', altSpd:'spd', altBurnDps:'burnDps',
  altBurnDur:'burnDur', altFreeze:'freeze', altChain:'chain', altMode:'mode'
};

export function unitDef(data, u) {
  const d = data.UNITS[u?.unitId];
  if (!d || !u.ups?.length) return d;
  if (u._def) return u._def;
  const out = { ...d };
  const odList = d.onDeath ? [{ type: d.onDeath, val: d.onDeathVal || 0, rad: d.onDeathRad || 85 }] : [];
  const altList = d.altDmg > 0 ? [{
    dmg: d.altDmg, cd: d.altCd || 0, range: d.altRange || 0, splash: d.altSplash || 0,
    ap: !!d.altAp, color: d.altColor || '', size: d.altSize || 0, spd: d.altSpd || 0,
    burnDps: d.altBurnDps || 0, burnDur: d.altBurnDur || 0, freeze: d.altFreeze || 0,
    chain: d.altChain || 0, mode: d.altMode || ''
  }] : [];
  for (const id of u.ups) {
    if (data.UPGRADES[id]?.evolves) out.evolved = true;
    const mods = data.UPGRADES[id]?.mods || [];
    const rawOd = mods.find(([k]) => k === 'onDeath')?.[1];
    let odEntry = odList[odList.length - 1] || null;
    const useOd = rawOd => {
      let type = rawOd, implicitCnt = 0;
      if (rawOd.startsWith('spawn:')) {
        const [, spId, spCnt] = rawOd.split(':').map(s => s.trim());
        type = `spawn:${spId}`;
        implicitCnt = spCnt ? Math.max(1, Math.round(Number(spCnt) || 1)) : (mods.some(([k]) => k === 'onDeathVal') ? 0 : 1);
      }
      odEntry = odList.find(x => x.type === type);
      if (!odEntry) { odEntry = { type, val: 0, rad: d.onDeathRad || 85 }; odList.push(odEntry); }
      odEntry.val += implicitCnt;
    };
    if (rawOd) useOd(rawOd);
    const newAlt = mods.some(([k, v]) => k === 'altDmg' && !v.endsWith('%') && parseFloat(v) > 0);
    let altTargets = altList;
    if (newAlt) {
      const a = { dmg:0, cd:0, range:0, splash:0, ap:false, color:'', size:0, spd:0, burnDps:0, burnDur:0, freeze:0, chain:0, mode:'' };
      altList.push(a);
      altTargets = [a];
    }
    for (const [k, v] of mods) {
      if (k === 'onDeath') { if (v !== rawOd) useOd(v); out.onDeath = odEntry.type; continue; }
      if (k === 'onDeathVal' && odEntry) {
        const n = parseFloat(v);
        if (!Number.isNaN(n)) odEntry.val += v.endsWith('%') ? (d.onDeathVal || 0) * n / 100 : n;
        out.onDeathVal = odEntry.val;
        continue;
      }
      if (k === 'onDeathRad' && odEntry) {
        const n = parseFloat(v);
        if (!Number.isNaN(n)) odEntry.rad += v.endsWith('%') ? (d.onDeathRad || 85) * n / 100 : n;
        out.onDeathRad = odEntry.rad;
        continue;
      }
      if (ALT_MAP[k]) {
        const ak = ALT_MAP[k], low = v.toLowerCase(), n = parseFloat(v);
        for (const a of altTargets) {
          if (low === 'true' || low === 'false') a[ak] = low === 'true';
          else if (typeof a[ak] === 'boolean' && !Number.isNaN(n)) a[ak] = n > 0;
          else if (Number.isNaN(n)) a[ak] = ak === 'mode' ? low : v;
          else if (ak === 'cd' && v.endsWith('%')) a.cd = Math.max(0.15, (a.cd || 2.5) * (1 + n / 100));
          else a[ak] = (a[ak] || 0) + (v.endsWith('%') ? (a[ak] || 0) * n / 100 : n);
        }
        continue;
      }
      if (k === 'gain' || k === 'summonGain') {
        const baseGain = d[k] || {}, cur = (out[k] = out[k] === d[k] ? { ...baseGain } : { ...out[k] });
        for (const part of String(v).toLowerCase().split(/[+|;,]/)) {
          const [rawName, rawAmt] = part.split(/[:=]/).map(s => s.trim());
          const res = RES_ALIAS[rawName] || rawName, n = parseFloat(rawAmt);
          if (!RES_INFO[res] || !rawAmt || Number.isNaN(n)) continue;
          const next = (cur[res] || 0) + (rawAmt.endsWith('%') ? (baseGain[res] || 0) * n / 100 : n);
          if (Math.abs(next) > 1e-6) cur[res] = next; else delete cur[res];
        }
        continue;
      }
      const low = v.toLowerCase(), n = parseFloat(v);
      if (low === 'true' || low === 'false') out[k] = low === 'true';
      else if (typeof d[k] === 'boolean' && !Number.isNaN(n)) out[k] = n > 0;
      else if (Number.isNaN(n)) out[k] = v;
      else if (k === 'cd') out.cd = Math.max(0.1, out.cd * (1 + n / 100));
      else out[k] = (out[k] || 0) + (v.endsWith('%') ? (d[k] || 0) * n / 100 : n);
    }
  }
  out._orbits = orbitRings(data, u.ups);
  out._booms = boomSets(data, u.ups);
  out._shots = shotSets(data, u.ups);
  out._onDeaths = odList;
  out._alts = altList;
  out.altDmg = altList.reduce((s, a) => s + (a.dmg || 0), 0);
  return (u._def = out);
}// adds one upgrade to a living unit; HP upgrades add only the extra amount
function apply(data, u, id) {
  const was = unitDef(data, u);
  (u.ups ||= []).push(id); delete u._def;
  const now = unitDef(data, u), hp = Math.round(now.hp - was.hp), mult = u.totemHpMult || 1;
  if (hp) { u.baseMaxHp = (u.baseMaxHp || u.maxHp / mult) + hp; u.maxHp += Math.round(hp * mult); u.hp += Math.round(hp * mult); }
  const oh = Math.round((now.oh || 0) - (was.oh || 0));
  if (oh) u.oh = Math.max(0, (u.oh || 0) + oh);
  u.dmg += Math.round(now.dmg - was.dmg);
  u.armor += now.armor - was.armor;
  if (now.rally > was.rally) u.rallyPending = true;
}

// pays the difference in summonGain between two versions of a unit's stats
function paySummonExtra(data, state, owner, was, now, at) {
  let oy = 0;
  for (const res of Object.keys({ ...was?.summonGain, ...now?.summonGain })) {
    const amt = (now?.summonGain?.[res] || 0) - (was?.summonGain?.[res] || 0);
    if (Math.abs(amt) < 1e-6) continue;
    const total = Math.max(0, (state[res]?.[owner] || 0) + amt);
    (state[res] ||= { 1: 0, 2: 0 })[owner] = res === 'faith' ? Math.min(FAITH_MAX, total) : total;
    if (!at) continue;
    const text = `${amt > 0 ? '+' : ''}${amt} ${RES_INFO[res][0]}`, color = RES_INFO[res][1];
    if (owner === state.myId) state.effects.push({ type:'rtxt', x:at.x, y:at.y, text, color, oy, t:0, dur:1.85 });
    else if (state.pvpMode === 'host') state.netEvents.push({ t:'rtxt', x:Math.round(at.x), y:Math.round(at.y), s:text, col:color, oy });
    oy += 14;
  }
}

// ingredients that have merged into an evolution are hidden from tooltips
const shownUps = (data, ids) => {
  const used = ids.flatMap(id => data.UPGRADES[id]?.evolves?.split('+') || []);
  return ids.filter(id => !used.includes(id)).map(id => data.UPGRADES[id]).filter(Boolean);
};

// the oldest pick's options are rolled only when it reaches the front, then locked
export function frontPick(data, state, owner) {
  const q = state.picks?.[owner];
  while (q?.length) {
    const p = q[0];
    if (p.opts) return p;
    const d = data.UNITS[data.CARDS[p.uid]?.unit], have = state.ups?.[p.uid] || [];
    const pool = d ? Object.values(data.UPGRADES).filter(g =>
      (!g.evolves || (!have.includes(g.id) && g.evolves.split('+').every(x => have.includes(x)))) &&
      (!g.requires || g.requires === (g.requires === 'ranged' || g.requires === 'melee' ? (d.range > 40 ? 'ranged' : 'melee') : (d.flying ? 'flying' : 'ground'))) &&
      !have.some(h => g.excludes.includes(h) || data.UPGRADES[h]?.excludes.includes(g.id))) : [];
    p.opts = [];
    while (pool.length && p.opts.length < 3) {
      let r = Math.random() * pool.reduce((s, g) => s + g.weight, 0), i = 0;
      while (i < pool.length - 1 && (r -= pool[i].weight) > 0) i++;
      p.opts.push(pool.splice(i, 1)[0].id);
    }
    if (p.opts.length) return p;
    q.shift();
  }
  return null;
}

export function choose(data, state, owner, id, uid) {
  const p = frontPick(data, state, owner);
  if (!p || p.uid !== uid || !p.opts.includes(id)) return;
  state.picks[owner].shift();
  const unitId = data.CARDS[uid]?.unit, had = [...(state.ups?.[uid] || [])];
  ((state.ups ||= {})[uid] ||= []).push(id);
  const at = state.units.find(u => u.champ === uid && u.owner === owner && u.hp > 0);
  paySummonExtra(data, state, owner, unitDef(data, { unitId, ups: had }), unitDef(data, { unitId, ups: [...had, id] }), at);
  for (const u of state.units) if (u.champ === uid && u.owner === owner && u.hp > 0) apply(data, u, id);
  if (!data.UPGRADES[id]?.evolves) return;
  for (const u of state.units) if (u.champ === uid && u.owner === owner && u.hp > 0) {
    const x = Math.round(u.x), y = Math.round(u.y);
    state.effects.push({ type:'text', x, y, text:'EVOLVED!', color:'#f5c451', t:0, dur:1.8 },
      { type:'ring', x, y, r:60, color:'#f5c451', fill:null, t:0, dur:0.8 });
    if (state.pvpMode === 'host') state.netEvents.push({ t:'txt', x, y, s:'EVOLVED!', col:'#f5c451' }, { t:'ring', x, y, r:60, col:'#f5c451' });
  }
}

// called for the tracked unit of every unit card deployed
export function onDeploy(data, state, owner, uid, u) {
  if (data.UNITS[u.unitId]?.worker && !(u.unitId?.toLowerCase() === 'chicken' && (state.bonuses?.[owner]?.chickenMult || 1) > 1)) return;
  u.champ = uid;
  for (const id of state.ups?.[uid] || []) apply(data, u, id);
  paySummonExtra(data, state, owner, data.UNITS[u.unitId], unitDef(data, u), u);
  const n = ((state.plays ||= {})[uid] = (state.plays[uid] || 0) + 1);
  if (n < 2) return;
  ((state.picks ||= { 1: [], 2: [] })[owner]).push({ uid });
  if (owner !== state.myId && state.pvpMode !== 'host') { // AI picks at once
    const p = frontPick(data, state, owner);
    if (p) choose(data, state, owner, p.opts[Math.floor(Math.random() * p.opts.length)], uid);
  }
}

export const packUps = (data, state) => (frontPick(data, state, 2), {
  u: state.ups || {}, k: state.picks?.[2] || [],
  c: state.units.filter(u => u.champ).map(u => [u.id, u.champ, u.maxHp])
});
export function unpackUps(state, m) {
  if (!m) return;
  state.ups = m.u; (state.picks ||= { 1: [], 2: [] })[state.myId] = m.k;
  const byId = new Map(state.units.map(u => [u.id, u]));
  for (const [id, uid, maxHp] of m.c) { const u = byId.get(id); if (u && u.ups?.length !== m.u[uid]?.length) delete u._def;
    if (u) Object.assign(u, { champ: uid, ups: [...(m.u[uid] || [])], maxHp }); }
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]));
const square = (g, s = 22) => `<i style="display:inline-block;width:${s}px;height:${s}px;margin:0 2px;vertical-align:middle;background:${RARITY[g.rarity] || RARITY.common};border:1px solid #000"></i>`;
const ICON_CACHE = new Map();
let iconVer = 0;

function tintDataUrl(im, hex) {
  try {
    const sw = im.naturalWidth, sh = im.naturalHeight;
    if (!sw || !sh) return null;
    const scale = Math.min(1, 56 / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(im, 0, 0, w, h);
    const img = g.getImageData(0, 0, w, h), d = img.data;
    const n = parseInt(hex.slice(1), 16);
    const tr = (n >> 16) & 255, tg = (n >> 8) & 255, tb = n & 255;
    for (let i = 0; i < d.length; i += 4) {
      if (!d[i + 3]) continue;
      const v = Math.max(d[i], d[i + 1], d[i + 2]) / 255;
      d[i] = Math.round(tr * v);
      d[i + 1] = Math.round(tg * v);
      d[i + 2] = Math.round(tb * v);
    }
    g.putImageData(img, 0, 0);
    return c.toDataURL();
  } catch {
    return null;
  }
}

function upgradeIcon(g, s = 22) {
  const bg = RARITY[g?.rarity] || RARITY.common;
  const key = `${g?.id}|${g?.icon || ''}|${bg}`;
  if (!ICON_CACHE.has(key)) {
    const raw = String(g?.icon || '').trim() || String(g?.id || '').trim();
    const src = raw ? (/[/\\]/.test(raw) ? raw : `assets/${raw}${/\./.test(raw) ? '' : '.png'}`) : '';
    ICON_CACHE.set(key, src);
    if (src) {
      const im = new Image();
      im.onload = () => { ICON_CACHE.set(key, tintDataUrl(im, bg) || src); iconVer++; };
      im.onerror = () => { ICON_CACHE.set(key, ''); iconVer++; };
      im.src = src;
    }
  }
  const src = ICON_CACHE.get(key);
  if (!src) return square(g, s);
  return `<img src="${esc(src)}" alt="" style="display:inline-block;width:${s}px;height:${s}px;margin:0 2px;object-fit:contain;vertical-align:middle;image-rendering:pixelated" onerror="const i=document.createElement('i');i.style.cssText='display:inline-block;width:${s}px;height:${s}px;margin:0 2px;vertical-align:middle;background:${bg};border:1px solid #000';this.replaceWith(i)">`;
}
export const tipIcons = (data, state, uid) => {
  const list = shownUps(data, state?.ups?.[uid] || []);
  return list.length ? `<div style="margin-bottom:4px">${list.map(g => `${upgradeIcon(g, 22)}${esc(g.name)}`).join(' ')}</div>` : '';
};

export const unitUpsTip = (data, u) => {
  const list = shownUps(data, u?.ups || []);
  if (!list.length) return '';
  return `<div class="tip-ups" style="border-bottom:1px solid var(--bd);margin-bottom:6px;padding-bottom:3px">${list.map(g =>
    `<div style="display:flex;align-items:flex-start;gap:6px;margin-bottom:4px"><span style="flex-shrink:0;margin-top:2px">${upgradeIcon(g, 22)}</span><div><b>${esc(g.name)}</b>${g.desc ? `<br><span style="color:var(--mut);font-size:10.5px">${esc(g.desc)}</span>` : ''}</div></div>`
  ).join('')}</div>`;
};

export function mountTray(get) {
  const el = document.createElement('div');
el.style.cssText = 'position:fixed;right:10px;top:30%;z-index:30;width:232px;display:none;background:var(--panel);border:2px solid var(--bd-hi);border-radius:0;padding:8px;color:var(--txt);font-family:var(--px-body);font-size:11.5px;transform:scale(calc(var(--ui, 1) * 1.25));transform-origin:top right;box-shadow:inset 2px 2px 0 rgba(255,255,255,0.08), 5px 5px 0 rgba(0,0,0,0.8)';
  document.body.appendChild(el);
  let sig = '', open = true;
  const draw = () => {
    const { data, state } = get();
    const p = data && state && !state.over ? (state.pvpMode === 'guest' ? state.picks?.[state.myId]?.[0] : frontPick(data, state, state.myId)) : null;
    el.style.display = p?.opts ? 'block' : 'none';
    if (!p?.opts) { sig = ''; return; }
    const next = `${p.uid}|${p.opts}|${state.picks[state.myId].length}|${open}|${iconVer}`;
    if (next === sig) return;
    sig = next;
    const row = (html, fn) => { const b = document.createElement('button'); b.className = 'btn'; b.innerHTML = html; b.onclick = fn; b.style.cssText = 'display:block;width:100%;text-align:left;margin-top:6px;padding:6px 8px;border-radius:0;font-family:var(--px-body);font-size:11.5px;line-height:1.28;letter-spacing:0'; el.appendChild(b); };
    el.innerHTML = '';
    const evo = p.opts.map(id => data.UPGRADES[id]).find(g => g?.evolves);
    el.getAnimations().forEach(a => a.cancel());
    el.style.borderColor = evo ? '#f5c451' : 'var(--bd-hi)';
    if (evo) el.animate([{ boxShadow:'0 0 2px #f5c451' }, { boxShadow:'0 0 22px #f5c451' }], { duration:700, iterations:Infinity, direction:'alternate' });
    const card = data.CARDS[p.uid], uDef = data.UNITS[card?.unit], sk = card?.sprite || uDef?.sprite || card?.unit;
    if (sk) {
      const img = document.createElement('img');
      img.src = `assets/${sk}.png`;
      img.alt = card?.name || '';
      img.style.cssText = 'display:block;margin:0 auto 2px;height:52px;max-width:100%;object-fit:contain;image-rendering:pixelated';
      img.onerror = () => {
        const c = document.createElement('canvas'); c.width = 96; c.height = 56;
        c.style.cssText = 'display:block;margin:0 auto 2px';
        if (window.ART?.drawUnit && uDef) window.ART.drawUnit(c.getContext('2d'), { owner: state.myId, unitId: card.unit, facing: 1, walkPhase: 0 }, uDef, 48, 44);
        img.replaceWith(c);
      };
      el.appendChild(img);
    }
    row(`<div style="font-family:var(--px-head);font-size:16px;color:var(--gold);letter-spacing:0.03em;line-height:1">${evo ? 'Evolution!' : 'Resummon Upgrade'}</div><div style="display:flex;justify-content:space-between;align-items:center;margin-top:2px"><b>${esc(card.name)}</b><span>×${state.picks[state.myId].length} ${open ? '▾' : '▸'}</span></div>`, () => { open = !open; draw(); });
    if (open) for (const id of p.opts) {
      const g = data.UPGRADES[id];
      row(`<div style="display:flex;align-items:flex-start;gap:8px"><span style="flex-shrink:0;margin-top:2px">${upgradeIcon(g, 28)}</span><div><b>${esc(g.name)}</b><br>${g.evolves ? `<div>${g.evolves.split('+').map(x => upgradeIcon(data.UPGRADES[x], 18)).join('+')} → ${upgradeIcon(g, 18)}</div>` : ''}<span style="color:var(--mut);font-size:11px">${esc(g.desc)}</span></div></div>`, () => {
        if (g.evolves) window.SFX?.playUI('chest');
        if (state.pvpMode === 'guest') { window.NET.send({ type:'UPGRADE', id, uid:p.uid }); state.picks[state.myId].shift(); }
        else choose(data, state, state.myId, id, p.uid);
        draw();
      });
    }
  };
  setInterval(draw, 250);
}
// one ring per upgrade that has an orbit count; other orbit stats boost every ring
function orbitRings(data, ids) {
  let rings = [];
  const boosts = [], keys = { orbitDmg:'dmg', orbitRad:'rad', orbitSize:'size', orbitBurn:'burn', orbitColor:'color' };
  const change = (ring, m) => {
    for (const [k, key] of Object.entries(keys)) {
      const v = m[k];
      if (v === undefined) continue;
      if (key === 'color') ring.color = v;
      else ring[key] += (parseFloat(v) || 0) * (v.endsWith('%') ? ring[key] / 100 : 1);
    }
  };
  for (const id of ids) {
    const g = data.UPGRADES[id], m = Object.fromEntries(g?.mods || []), n = parseFloat(m.orbit) || 0;
    if (!n) { boosts.push(m); continue; }
    const from = g.evolves?.split('+') || [], eaten = rings.filter(r => from.includes(r.id));
    let ring;
    if (eaten.length) { // a fusion absorbs its ingredients' orbs, then adds its own stats
      rings = rings.filter(r => !eaten.includes(r));
      ring = { ...eaten[0], id, n: eaten.reduce((s, r) => s + r.n, n) };
      change(ring, m);
    } else {
      ring = { id, n, dmg: parseFloat(m.orbitDmg) || 8, rad: parseFloat(m.orbitRad) || 40,
        size: parseFloat(m.orbitSize) || 10, burn: parseFloat(m.orbitBurn) || 0, color: m.orbitColor || '#c084fc' };
    }
    rings.push(ring);
  }
  const placed = [];
  for (const ring of rings) {
    boosts.forEach(m => change(ring, m));
    ring.n = Math.min(8, Math.round(ring.n));
    ring.size = Math.max(4, Math.min(40, ring.size));
    while (placed.some(o => Math.abs(o.rad - ring.rad) < (o.size + ring.size) / 2)) ring.rad += 2; // no overlapping rings
    placed.push(ring);
  }
  return placed;
}

// one set per upgrade that has a boomerang count; other boom stats boost every set
function boomSets(data, ids) {
  const sets = [], boosts = [], keys = { boomDmg:'dmg', boomRange:'range', boomCd:'cd', boomSize:'size', boomColor:'color' };
  const change = (set, m) => {
    for (const [k, key] of Object.entries(keys)) {
      const v = m[k];
      if (v === undefined) continue;
      if (key === 'color') set.color = v;
      else set[key] += (parseFloat(v) || 0) * (v.endsWith('%') ? set[key] / 100 : 1);
    }
  };
  for (const id of ids) {
    const m = Object.fromEntries(data.UPGRADES[id]?.mods || []), n = parseFloat(m.boomerang) || 0;
    if (!n) { boosts.push(m); continue; }
    const num = (k, d) => parseFloat(m[k]) || d;
    sets.push({ n, dmg:num('boomDmg', 12), range:num('boomRange', 140), cd:num('boomCd', 2.5), size:num('boomSize', 14), color:m.boomColor || '#f5c451' });
  }
  for (const set of sets) {
    boosts.forEach(m => change(set, m));
    set.n = Math.min(6, Math.round(set.n));
    set.cd = Math.max(0.4, set.cd);
  }
  return sets;
}

// out and back along a shallow loop, always returning to wherever the thrower is now
export const BOOM_TIME = 1.1;
export function boomPos(b, u, now) {
  const k = Math.min(1, (now - b.born) / BOOM_TIME);
  const out = Math.sin(Math.PI * k) * b.o.range, side = Math.sin(2 * Math.PI * k) * b.o.range * 0.18;
  return { k, x:u.x + Math.cos(b.a) * out - Math.sin(b.a) * side, y:u.y + Math.sin(b.a) * out + Math.cos(b.a) * side };
}
