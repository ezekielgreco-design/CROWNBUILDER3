from pathlib import Path

def patch_file(filename, patches):
    path = Path(filename)
    raw = path.read_bytes()
    nl = "\r\n" if b"\r\n" in raw else "\n"
    text = raw.decode("utf-8").replace("\r\n", "\n")

    changed = False
    for idx, (old, new) in enumerate(patches, 1):
        if new in text:
            continue
        if old not in text:
            raise SystemExit(f"Could not find target block #{idx} in {filename}.")
        text = text.replace(old, new, 1)
        changed = True

    if changed:
        path.write_bytes(text.replace("\n", nl).encode("utf-8"))
        print(f"Patched {filename}.")
    else:
        print(f"{filename} is already patched.")

patch_file("sim.js", [
    (
        r"""export function addBolt(state, x1, y1, x2, y2, color = '#67e8f9', netEv = true) {
  if (state.effects.length < 180) state.effects.push({ type:'bolt', x1, y1, x2, y2, color, t:0, dur:0.22 });
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 36) {
    state.netEvents.push({ t:'bolt', x1:Math.round(x1), y1:Math.round(y1), x2:Math.round(x2), y2:Math.round(y2), col:color });
  }
}""",
        r"""export function addBolt(state, x1, y1, x2, y2, color = '#67e8f9', netEv = true) {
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
}""",
    ),
    (
        r"""export const isTroopSpawner = (data, b) => { const c = getStructDef(data, b.cardId); return c?.bType === 'barracks' && hasSpawnUnit(data, c.unit); };""",
        r"""const isRandomUnitSpec = spec => {
  const s = String(spec || '').trim().toLowerCase();
  return s === 'random' || s.startsWith('random!');
};

export const isTroopSpawner = (data, b) => { const c = getStructDef(data, b.cardId); return c?.bType === 'barracks' && hasSpawnUnit(data, c.unit); };""",
    ),
    (
        r"""        let spawnedVehicle = false;
        for (let i = 0; i < (c.count || 1); i++) {
          const uid = resolveSpawnUnit(data, c.unit);
          if (!uid) continue;
          if (data.UNITS[uid]?.vehicle) spawnedVehicle = true;
          const spawned = spawnUnit(data, state, b.owner, uid, sx, b.y, { dmgMult:dmgM, armor:armB }, null, false);
          if (spawned && b.rallyPoint) sendToRally(spawned, b.rallyPoint);
        }""",
        r"""        let spawnedVehicle = false;
        const randomSpawn = isRandomUnitSpec(c.unit);
        for (let i = 0; i < (c.count || 1); i++) {
          const uid = resolveSpawnUnit(data, c.unit);
          if (!uid) continue;
          if (data.UNITS[uid]?.vehicle) spawnedVehicle = true;
          const spawned = spawnUnit(data, state, b.owner, uid, sx, b.y, { dmgMult:dmgM, armor:armB }, null, false);
          if (spawned && randomSpawn) addBeam(state, spawned.x, spawned.y, '#38bdf8', '#e0f2fe', 85, 10, 0.7);
          if (spawned && b.rallyPoint) sendToRally(spawned, b.rallyPoint);
        }""",
    ),
    (
        r"""  const dmgVal = c.spawnDmg !== undefined ? c.spawnDmg : c.dmg;
  const boom = !!c.boom;""",
        r"""  const dmgVal = c.spawnDmg !== undefined ? c.spawnDmg : c.dmg;
  const boom = !!c.boom;
  if (String(cardId).split('#')[0].toLowerCase() === 'gembeam') {
    const tgtMode = c.spawnDmgTarget || 'all';
    const unitTgt = tgtMode !== 'buildings' ? findNearestEnemyUnit(state, wx, wy, rad, owner, true) : null;
    let bldgTgt = null;
    if (!unitTgt && tgtMode !== 'units') {
      let bestD = Infinity;
      for (const b of state.buildings) {
        if (!foe(b.owner, owner)) continue;
        const d = distToBldg(b, wx, wy);
        if (d <= rad && d < bestD) { bestD = d; bldgTgt = b; }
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
    return;
  }""",
    ),
])

patch_file("render.js", [
    (
        r"""    const pad = ef.type === 'ring' ? (ef.r || 2) * 32 : ef.type === 'beacon' ? 220 : ef.type === 'boom' ? ef.r * 48 + 90 : 90;""",
        r"""    const pad = ef.type === 'ring' ? (ef.r || 2) * 32 : ef.type === 'beacon' ? 220 : ef.type === 'beam' ? 120 : ef.type === 'laser' ? 450 : ef.type === 'boom' ? ef.r * 48 + 90 : 90;""",
    ),
    (
        r"""    } else if (ef.type === 'beacon') {
      if (ez) ctx.translate(0, -ez * ELEV_PX);
      const wave = (p * 3) % 1;
      ctx.globalAlpha = (1 - wave) * (1 - p * 0.45) * 0.9;
      ART.drawIsoEllipse(ctx, ef.x / TILE, ef.y / TILE, 1.0 + wave * 5.4, null, '#fde047');""",
        r"""    } else if (ef.type === 'beacon') {
      if (ez) ctx.translate(0, -ez * ELEV_PX);
      const wave = (p * 3) % 1;
      ctx.globalAlpha = (1 - wave) * (1 - p * 0.45) * 0.9;
      ART.drawIsoEllipse(ctx, ef.x / TILE, ef.y / TILE, 1.0 + wave * 5.4, null, '#fde047');
    } else if (ef.type === 'beam') {
      if (ez) ctx.translate(0, -ez * ELEV_PX);
      const shrink = 1 - p * 0.45, w = (ef.w || 10) * shrink, h = ef.h || 85;
      ctx.globalAlpha = (1 - p) * 0.45;
      ctx.fillStyle = ef.color || '#38bdf8';
      ctx.fillRect(Math.round(pt.x - w / 2), Math.round(pt.y - h), Math.max(1, Math.round(w)), h);
      ctx.globalAlpha = (1 - p) * 0.85;
      ctx.fillStyle = ef.core || '#e0f2fe';
      ctx.fillRect(Math.round(pt.x - w * 0.22), Math.round(pt.y - h), Math.max(1, Math.round(w * 0.44)), h);
      ctx.globalAlpha = (1 - p) * 0.75;
      ART.drawIsoEllipse(ctx, ef.x / TILE, ef.y / TILE, 0.75 * (0.6 + 0.5 * p), null, ef.core || '#a5f3fc');
    } else if (ef.type === 'laser') {
      if (ez) ctx.translate(0, -ez * ELEV_PX);
      const tx = pt.x, ty = pt.y - 10, sx = tx - 90, sy = ty - 420;
      const dx = tx - sx, dy = ty - sy, len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len, wOut = 7 * (1 - p * 0.7), wIn = 2.5 * (1 - p * 0.7);
      ctx.globalAlpha = (1 - p) * 0.78;
      ctx.fillStyle = ef.color || '#a855f7';
      ctx.beginPath();
      ctx.moveTo(sx + nx * wOut, sy + ny * wOut); ctx.lineTo(tx + nx * wOut * 0.7, ty + ny * wOut * 0.7);
      ctx.lineTo(tx - nx * wOut * 0.7, ty - ny * wOut * 0.7); ctx.lineTo(sx - nx * wOut, sy - ny * wOut);
      ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1 - p;
      ctx.fillStyle = ef.core || '#f5d0fe';
      ctx.beginPath();
      ctx.moveTo(sx + nx * wIn, sy + ny * wIn); ctx.lineTo(tx + nx * wIn * 0.6, ty + ny * wIn * 0.6);
      ctx.lineTo(tx - nx * wIn * 0.6, ty - ny * wIn * 0.6); ctx.lineTo(sx - nx * wIn, sy - ny * wIn);
      ctx.closePath(); ctx.fill();
      ART.drawIsoEllipse(ctx, ef.x / TILE, ef.y / TILE, 0.9 * (1 - p * 0.5), ef.core || '#f5d0fe', null);""",
    ),
])

patch_file("pvp.js", [
    (
        r"""  addArrows, addBolt, addPelt, addDmgNum, addExplosion, addHealNum, addResText, addRing, addText, applyCrater, applyFlood, applyRaise,""",
        r"""  addArrows, addBeam, addBolt, addLaser, addPelt, addDmgNum, addExplosion, addHealNum, addResText, addRing, addText, applyCrater, applyFlood, applyRaise,""",
    ),
    (
        r"""    else if (ev.t === 'bolt') addBolt(state, ev.x1, ev.y1, ev.x2, ev.y2, ev.col, false);""",
        r"""    else if (ev.t === 'bolt') addBolt(state, ev.x1, ev.y1, ev.x2, ev.y2, ev.col, false);
    else if (ev.t === 'beam') addBeam(state, ev.x, ev.y, ev.col, ev.c2, ev.h, ev.w, ev.d, false);
    else if (ev.t === 'laser') addLaser(state, ev.x, ev.y, ev.col, ev.c2, ev.d, false);""",
    ),
])