from pathlib import Path

ROOT = Path(__file__).resolve().parent


def patch_file(filename, patches):
    path = ROOT / filename
    if not path.exists():
        print(f"[MISS] {filename} (file not found)")
        return

    raw = path.read_text(encoding="utf-8")
    eol = "\r\n" if "\r\n" in raw else "\n"
    text = raw.replace("\r\n", "\n")
    changed = False

    for p in patches:
        label = p["label"]
        done = p["done"]
        old = p["old"]
        new = p["new"]

        if done in text:
            print(f"  [SKIP] {filename}: {label} (already applied)")
            continue
        if old not in text:
            print(f"  [MISS] {filename}: {label} (pattern not found)")
            continue
        cnt = text.count(old)
        if cnt != 1:
            print(f"  [WARN] {filename}: {label} (matched {cnt} times, skipped)")
            continue

        text = text.replace(old, new, 1)
        changed = True
        print(f"  [OK]   {filename}: {label}")

    if changed:
        path.write_text(text.replace("\n", eol), encoding="utf-8")


print("Applying Kingdom Dragon + projSize 200 patch...")

# 1) sim.js
patch_file("sim.js", [
    {
        "label": "Raise damage & heal popup height for kingdomdragon",
        "done": "_kdPopZ",
        "old": r'''export function addDmgNum(state, t, dmg, isB, netEv = true, crit = false) {
  const v = Math.round(dmg);
  if (v <= 0 || state.effects.length > 150) return;
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 24) {
    state.netEvents.push({ t:'dmg', x:Math.round(t.x), y:Math.round(t.y), v, isB, own:t.owner || 0, cr:crit ? 1 : 0 });
  }
  const scary = t.owner === state.myId;
  state.effects.push({
    type:'dmg', x: t.x + (Math.random() - 0.5) * 14, y: t.y + (Math.random() - 0.5) * 10, z: isB ? 22 : 10,
    vx: (Math.random() - 0.5) * 12, text: scary ? `-${v}` : `${v}`, color: scary ? (crit ? '#fb923c' : '#FF6E7F') : (crit ? '#fde047' : '#ffffff'),
    scary, big: crit || v >= 24, t: 0, dur: 0.65
  });
}

export function addHealNum(state, t, amt, isB, netEv = true) {
  const v = Math.round(amt);
  if (v <= 0 || state.effects.length > 150) return;
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 28) {
    state.netEvents.push({ t:'heal', x:Math.round(t.x), y:Math.round(t.y), v, isB });
  }
  state.effects.push({
    type:'dmg', x: t.x + (Math.random() - 0.5) * 14, y: t.y + (Math.random() - 0.5) * 10, z: isB ? 22 : 10,
    vx: (Math.random() - 0.5) * 10, text: `+${v}`, color: '#4ade80',
    scary: false, big: v >= 24, t: 0, dur: 0.7
  });
}''',
        "new": r'''export function addDmgNum(state, t, dmg, isB, netEv = true, crit = false, zOv = null) {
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
}''',
    },
    {
        "label": "Store _popZ on spawned kingdomdragon & _kdPopZ on state",
        "done": "u._popZ =",
        "old": r'''  if (def.rally > 0) u.rallyPending = true;
  syncUnitTotemHp(data, state, u);''',
        "new": r'''  if (unitId === 'kingdomdragon') {
    u._popZ = Math.round((def.sz || 180) * 0.68 * 0.82);
    state._kdPopZ = u._popZ;
  }
  if (def.rally > 0) u.rallyPending = true;
  syncUnitTotemHp(data, state, u);''',
    },
    {
        "label": "Add unitShotOrigin helper",
        "done": "function unitShotOrigin",
        "old": r'''function stepAltAttack(data, state, u, def, byOwn, haste, myBns, dt) {''',
        "new": r'''function unitShotOrigin(u, def) {
  if (u.unitId !== 'kingdomdragon') return { x: u.x, y: u.y, z: 0 };
  const h = (def.sz >= 35 ? 0.68 : 0.58) * (def.sz || 180);
  const asp = window.ART?.spriteAspect?.(def.sprite || u.unitId) || 0.72;
  const w = h / asp;
  const dx = (u.facing || 1) * w * 0.25;
  const wx = (dx / 28) * TILE;
  return { x: u.x + wx, y: u.y - wx, z: Math.round(h * 0.58) };
}

function stepAltAttack(data, state, u, def, byOwn, haste, myBns, dt) {''',
    },
    {
        "label": "Launch stepAltAttack projectiles from unitShotOrigin",
        "done": "dist0: Math.hypot(tx - so.x",
        "old": r'''    color ||= (splash > 0 ? '#fb923c' : (u.owner === 1 ? '#67e8f9' : '#fda4af'));
    sfxAt(state, splash > 0 ? 'boom' : 'bow', u.x, u.y);
    state.projectiles.push({
      owner: u.owner, x: u.x, y: u.y, target: tgt, tx, ty, isB, isProp: false, blind,
      spd, dmg, ap, splash, sm: 1, color, pw, ph: splash > 0 ? pw : Math.max(2, Math.round(pw * 0.6)),
      attUnit: u, burnDps, burnDur, freeze, chain, chainRange: def.chainRange || 130, chainMult: def.chainMult || 0.75
    });''',
        "new": r'''    color ||= (splash > 0 ? '#fb923c' : (u.owner === 1 ? '#67e8f9' : '#fda4af'));
    sfxAt(state, splash > 0 ? 'boom' : 'bow', u.x, u.y);
    const so = unitShotOrigin(u, def);
    state.projectiles.push({
      owner: u.owner, x: so.x, y: so.y, pz: so.z, startZ: so.z, dist0: Math.hypot(tx - so.x, ty - so.y) || 1,
      target: tgt, tx, ty, isB, isProp: false, blind,
      spd, dmg, ap, splash, sm: 1, color, pw, ph: splash > 0 ? pw : Math.max(2, Math.round(pw * 0.6)),
      attUnit: u, burnDps, burnDur, freeze, chain, chainRange: def.chainRange || 130, chainMult: def.chainMult || 0.75
    });''',
    },
    {
        "label": "Launch primary ranged projectiles from unitShotOrigin",
        "done": "dist0: Math.hypot(tgt.x - so.x",
        "old": r'''                const pSz = def.projSize || (def.splash ? 7 : 5), pCol = def.projColor || (u.unitId === 'wyvern' ? '#fb923c' : (u.unitId === 'airship' ? '#f5c451' : (def.splash ? '#fb923c' : (u.owner === 1 ? '#67e8f9' : '#fda4af')))), pSpd = def.projSpd || (def.splash ? 245 : 350);
                state.projectiles.push({ owner:u.owner, x:u.x, y:u.y, target:tgt, tx:tgt.x, ty:tgt.y, isB, isProp, spd:pSpd, dmg, ap:def.ap, splash: isProp ? 0 : def.splash, sm:splashMult(def), color:pCol, pw:pSz, ph:def.splash ? pSz : Math.max(2, Math.round(pSz * 0.6)), attUnit:u, burnDps: def.burnDps || 0, burnDur: def.burnDur || 0, freeze: def.freeze || 0, chain: isProp ? 0 : (def.chain || 0), chainRange: def.chainRange || 130, chainMult: def.chainMult || 0.75 });''',
        "new": r'''                const pSz = def.projSize || (def.splash ? 7 : 5), pCol = def.projColor || (u.unitId === 'wyvern' ? '#fb923c' : (u.unitId === 'airship' ? '#f5c451' : (def.splash ? '#fb923c' : (u.owner === 1 ? '#67e8f9' : '#fda4af')))), pSpd = def.projSpd || (def.splash ? 245 : 350);
                const so = unitShotOrigin(u, def);
                state.projectiles.push({ owner:u.owner, x:so.x, y:so.y, pz:so.z, startZ:so.z, dist0:Math.hypot(tgt.x - so.x, tgt.y - so.y) || 1, target:tgt, tx:tgt.x, ty:tgt.y, isB, isProp, spd:pSpd, dmg, ap:def.ap, splash: isProp ? 0 : def.splash, sm:splashMult(def), color:pCol, pw:pSz, ph:def.splash ? pSz : Math.max(2, Math.round(pSz * 0.6)), attUnit:u, burnDps: def.burnDps || 0, burnDur: def.burnDur || 0, freeze: def.freeze || 0, chain: isProp ? 0 : (def.chain || 0), chainRange: def.chainRange || 130, chainMult: def.chainMult || 0.75 });''',
    },
    {
        "label": "Interpolate projectile pz height toward target",
        "done": "if (p.startZ > 0) p.pz",
        "old": r'''      p.x += (dx / d) * p.spd * dt; p.y += (dy / d) * p.spd * dt;''',
        "new": r'''      p.x += (dx / d) * p.spd * dt; p.y += (dy / d) * p.spd * dt;
      if (p.startZ > 0) p.pz = p.startZ * Math.min(1, Math.hypot(p.tx - p.x, p.ty - p.y) / (p.dist0 || 1));''',
    },
    {
        "label": "Mark stepAltAttack projectiles with isAlt: true",
        "done": "isAlt: true,",
        "old": r'''      target: tgt, tx, ty, isB, isProp: false, blind,''',
        "new": r'''      target: tgt, tx, ty, isB, isProp: false, blind, isAlt: true,''',
    },
    {
        "label": "Play explosion on Kingdom Dragon primary projectile impact",
        "done": "p.attUnit?.unitId === 'kingdomdragon'",
        "old": r'''    if (d <= p.spd * dt + 4) {
      if (p.splash > 0) {
        addRing(state, p.tx, p.ty, p.splash / TILE, '#fb923c', true, '#fb923c', 0.28); sfxAt(state, 'boom', p.tx, p.ty);''',
        "new": r'''    if (d <= p.spd * dt + 4) {
      const kdBoom = p.attUnit?.unitId === 'kingdomdragon' && !p.isAlt;
      if (kdBoom) {
        addExplosion(state, p.tx, p.ty, Math.max(1.8, (p.splash || 50) / TILE), p.color || '#38bdf8', 0, p.owner);
        sfxAt(state, 'boom', p.tx, p.ty);
      }
      if (p.splash > 0) {
        if (!kdBoom) { addRing(state, p.tx, p.ty, p.splash / TILE, '#fb923c', true, '#fb923c', 0.28); sfxAt(state, 'boom', p.tx, p.ty); }''',
    },
    {
        "label": "Play explosion on Kingdom Dragon melee/cleave impact too",
        "done": "u.unitId === 'kingdomdragon'",
        "old": r'''              } else if (def.splash > 0) {
                addRing(state, tgt.x, tgt.y, def.splash / TILE, '#fb923c', true, '#fb923c', 0.28); sfxAt(state, 'boom', tgt.x, tgt.y);
                forEachUnitInRadius(state, tgt.x, tgt.y, def.splash, e => { if (foe(e.owner, u.owner)) applyDmg(data, state, e, e === tgt ? dmg : dmg * splashMult(def), def.ap, false, u.owner, false, u); });
                for (const b of state.buildings) if (foe(b.owner, u.owner) && distToBldg(b, tgt.x, tgt.y) <= def.splash) applyDmg(data, state, b, b === tgt ? dmg : dmg * splashMult(def), def.ap, true, u.owner, false, u);
                if (def.chain > 0) triggerChainLightning(data, state, tgt, isB, dmg, u.owner, def.chain, def.chainRange || 130, def.chainMult || 0.75, def, u);
                unitCrater(data, state, def, tgt.x, tgt.y, u.owner);
              } else {
                applyDmg(data, state, tgt, dmg, def.ap, isB, u.owner, true, u);
                if (def.chain > 0) triggerChainLightning(data, state, tgt, isB, dmg, u.owner, def.chain, def.chainRange || 130, def.chainMult || 0.75, def, u);
              }''',
        "new": r'''              } else if (def.splash > 0) {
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
              }''',
    },
])

# 2) render.js
patch_file("render.js", [
    {
        "label": "Bump cubeSprite resolution for large projectiles",
        "done": "CUBE_RES = 64",
        "old": r'''const CUBE_RES = 24, cubeSprites = new Map();''',
        "new": r'''const CUBE_RES = 64, cubeSprites = new Map();''',
    },
    {
        "label": "Raise max projectile render size from 24 to 200",
        "done": "Math.min(200, p.pw",
        "old": r'''    const rx = Math.min(24, p.pw || (p.splash ? 7 : 5)) * 0.55;
    const ry = Math.min(24, p.ph || (p.splash ? 7 : 3)) * 0.55;''',
        "new": r'''    const rx = Math.min(200, p.pw || (p.splash ? 7 : 5)) * 0.55;
    const ry = Math.min(200, p.ph || (p.splash ? 7 : 3)) * 0.55;''',
    },
    {
        "label": "Offset projectile render height by p.pz",
        "done": "(p.pz || 0)",
        "old": r'''    const cx = pt.x, cy = pt.y - 10;''',
        "new": r'''    const cx = pt.x, cy = pt.y - 10 - (p.pz || 0);''',
    },
])

# 3) pvp.js
patch_file("pvp.js", [
    {
        "label": "Pack projectile pz height for PvP guest",
        "done": "Math.round(p.pz || 0)",
        "old": r'''    pr: state.projectiles.map(p => [Math.round(p.x), Math.round(p.y), p.splash ? 1 : 0, p.color, p.pw || 5, p.ph || 3]),''',
        "new": r'''    pr: state.projectiles.map(p => [Math.round(p.x), Math.round(p.y), p.splash ? 1 : 0, p.color, p.pw || 5, p.ph || 3, Math.round(p.pz || 0)]),''',
    },
    {
        "label": "Unpack projectile pz height on PvP guest",
        "done": "pz: pz || 0",
        "old": r'''  state.projectiles = m.pr.map(([x, y, splash, color, pw, ph]) => ({ x, y, splash, color, pw: pw || 5, ph: ph || 3 }));''',
        "new": r'''  state.projectiles = m.pr.map(([x, y, splash, color, pw, ph, pz]) => ({ x, y, splash, color, pw: pw || 5, ph: ph || 3, pz: pz || 0 }));''',
    },
    {
        "label": "Pass popup z height for dmg and heal events on PvP guest",
        "done": "ev.z ?? null",
        "old": r'''    else if (ev.t === 'dmg') addDmgNum(state, { x:ev.x, y:ev.y, owner:ev.own }, ev.v, ev.isB, false, !!ev.cr);
    else if (ev.t === 'kg') ui.onKingdom?.(ev.m);
    else if (ev.t === 'heal') addHealNum(state, { x:ev.x, y:ev.y }, ev.v, ev.isB, false);''',
        "new": r'''    else if (ev.t === 'dmg') addDmgNum(state, { x:ev.x, y:ev.y, owner:ev.own }, ev.v, ev.isB, false, !!ev.cr, ev.z ?? null);
    else if (ev.t === 'kg') ui.onKingdom?.(ev.m);
    else if (ev.t === 'heal') addHealNum(state, { x:ev.x, y:ev.y }, ev.v, ev.isB, false, ev.z ?? null);''',
    },
])

print("Done! Hard-refresh your browser (Ctrl+Shift+R) to load the changes.")