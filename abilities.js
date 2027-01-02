// abilities.js — upgrade attacks (mod "shot:<kind>"): fan of knives, spear, axe, slash, diamond slash
import './attack-art.js';
import { unitDef } from './upgrades.js';
import { TILE } from './data.js';

const KIND = { // speed, hit radius, life, pierce, and defaults for damage, cooldown, count
  dagger:{ spd:420, r:6, life:0.6, dmg:6, cd:1.5, n:3 }, spear:{ spd:480, r:7, life:0.8, pierce:true, dmg:16, cd:2, n:1 },
  axe:{ spd:230, r:11, life:1.1, pierce:true, dmg:14, cd:2.2, n:1 },
  slash:{ spd:0, r:40, life:0.18, pierce:true, dmg:12, cd:0.9, n:1 }, diamond:{ spd:0, r:40, life:0.18, pierce:true, dmg:22, cd:0.9, n:1 }
};

// one set per kind; a second copy adds 40% damage, and a fusion replaces what it evolved from
export function shotSets(data, ids) {
  const sets = {}, eaten = new Set(ids.flatMap(id => data.UPGRADES[id]?.evolves?.split('+') || []));
  for (const id of ids) {
    const m = Object.fromEntries(data.UPGRADES[id]?.mods || []), k = KIND[m.shot];
    if (!k || eaten.has(id)) continue;
    const num = (key, d) => parseFloat(m[key]) || d;
    if (sets[m.shot]) sets[m.shot].dmg += num('shotDmg', k.dmg) * 0.4;
    else sets[m.shot] = { kind:m.shot, dmg:num('shotDmg', k.dmg), cd:Math.max(0.3, num('shotCd', k.cd)), n:Math.min(8, num('shotNum', k.n)) };
  }
  return Object.values(sets);
}

export function stepAbilities(data, state, near, foe, hurt) {
  const now = state.orbClock || 0, byId = new Map();
  for (const u of state.units) {
    if (!u.ups?.length || u.hp <= 0 || u.landed === false) continue;
    byId.set(u.id, u);
    for (const set of unitDef(data, u)?._shots || []) {
      const next = (u._shotNext ||= {});
      if (now < (next[set.kind] || 0)) continue;
      next[set.kind] = now + set.cd;
      let target = null, best = KIND[set.kind].spd ? 260 : 80;
      near(state, u.x, u.y, best, e => {
        const d = Math.hypot(e.x - u.x, e.y - u.y);
        if (e.hp > 0 && foe(u.owner, e.owner) && d < best) { best = d; target = e; }
      });
      // nothing in range: still fire, in a random direction
      const aim = target ? Math.atan2(target.y - u.y, target.x - u.x) : Math.random() * Math.PI * 2;
      for (let i = 0; i < set.n; i++) {
        const s = { uid:u.id, kind:set.kind, x:u.x, y:u.y, a:aim + (i - (set.n - 1) / 2) * 0.25, dmg:set.dmg };
        (state.shots ||= []).push({ ...s, born:now });
        if (state.pvpMode === 'host' && state.netEvents.length < 40) state.netEvents.push({ t:'shot', s });
      }
    }
  }
  state.shots = (state.shots || []).filter(s => {
    const u = byId.get(s.uid), k = KIND[s.kind], age = now - s.born;
    if (!u || age >= k.life || s.done) return false;
    const melee = !k.spd, x = melee ? u.x : s.x + Math.cos(s.a) * k.spd * age, y = melee ? u.y : s.y + Math.sin(s.a) * k.spd * age;
    const hits = (s.hit ||= new Set());
    near(state, x, y, k.r + 7, e => {
      if (s.done || e.hp <= 0 || !foe(u.owner, e.owner) || hits.has(e.id)) return;
      if (melee && Math.cos(Math.atan2(e.y - y, e.x - x) - s.a) < 0.3) return; // only in front
      hits.add(e.id);
      hurt(e, s.dmg, u);
      if (!k.pierce) s.done = true;
    });
    return !s.done;
  });
}

// p is the thrower's position on screen, height included
export function drawAbilities(ctx, state, u, p) {
  const guest = state.pvpMode === 'guest', now = guest ? performance.now() / 1000 : state.orbClock || 0;
  for (const s of state.shots || []) {
    if (s.uid !== u.id) continue;
    const k = KIND[s.kind], age = now - s.born;
    if (age >= k.life) continue;
    if (!k.spd) { window.ATTACK_ART.drawSlash(ctx, p.x, p.y, s.a, age, { diamond:s.kind === 'diamond', flip:!!(Math.floor(s.born * 10) % 2) }); continue; }
    const dx = (s.x + Math.cos(s.a) * k.spd * age - u.x) / TILE, dy = (s.y + Math.sin(s.a) * k.spd * age - u.y) / TILE;
    window.ATTACK_ART.drawShot(ctx, s.kind, p.x + (dx - dy) * 14, p.y + (dx + dy) * 7, s.a, age);
  }
  if (guest && state.shots) state.shots = state.shots.filter(s => now - s.born < 1.2);
}
