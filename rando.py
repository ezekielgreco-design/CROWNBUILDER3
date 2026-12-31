from pathlib import Path

path = Path("sim.js")
raw = path.read_bytes()
nl = "\r\n" if b"\r\n" in raw else "\n"
text = raw.decode("utf-8").replace("\r\n", "\n")

patches = [
    (
        r"""export const isTroopSpawner = (data, b) => { const c = getStructDef(data, b.cardId); return c?.bType === 'barracks' && !!data.UNITS[c.unit]; };""",
        r"""function hasSpawnUnit(data, spec) {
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

export const isTroopSpawner = (data, b) => { const c = getStructDef(data, b.cardId); return c?.bType === 'barracks' && hasSpawnUnit(data, c.unit); };""",
    ),
    (
        r"""  if (c.unit && data.UNITS[c.unit] && state.td?.phase === 'active' && (b.timer += dt) >= (c.interval || 9)) {
    b.timer = 0;
    for (let i = 0; i < c.count; i++) {
      const u = spawnUnit(data, state, 3, c.unit, b.x, (b.gy + b.h) * TILE + 10, { dmgMult: mult, armor: 0 }, null, true);
      if (!u) continue;
      u.isWave = true; u.isBoss = false; u.retreating = false; u.combatIdleT = 0;
      u.hp = u.maxHp = Math.round(data.UNITS[c.unit].hp * mult);
      u.dmg = Math.round(data.UNITS[c.unit].dmg * mult);""",
        r"""  if (hasSpawnUnit(data, c.unit) && state.td?.phase === 'active' && (b.timer += dt) >= (c.interval || 9)) {
    b.timer = 0;
    for (let i = 0; i < c.count; i++) {
      const uid = resolveSpawnUnit(data, c.unit);
      if (!uid) continue;
      const u = spawnUnit(data, state, 3, uid, b.x, (b.gy + b.h) * TILE + 10, { dmgMult: mult, armor: 0 }, null, true);
      if (!u) continue;
      u.isWave = true; u.isBoss = false; u.retreating = false; u.combatIdleT = 0;
      u.hp = u.maxHp = Math.round(data.UNITS[uid].hp * mult);
      u.dmg = Math.round(data.UNITS[uid].dmg * mult);""",
    ),
    (
        r"""    if (c.bType === 'barracks' && c.unit && data.UNITS[c.unit]) {
      const cl = adjBldgs(state, b, o => (getStructDef(data, o.cardId)?.adjSpawn || 0) > 0), iv = c.interval || 9.0;
      b.timer += dt * (1 + cl.reduce((s, x) => s + getStructDef(data, x.cardId).adjSpawn, 0)) * bns[b.owner].spawn;
      // a patrol rally ends with the building it guards
      if (b.rallyPoint?.bldgId && !state.buildings.some(o => o.id === b.rallyPoint.bldgId && o.owner === b.owner)) b.rallyPoint = null;
      if (b.timer >= iv) {
        b.timer -= iv;
        const fg = adjBldgs(state, b, o => { const sd = getStructDef(data, o.cardId); return (sd?.adjDmg || 0) > 0 || (sd?.adjArmor || 0) > 0; });
        const dmgM = 1 + fg.reduce((s, f) => s + (getStructDef(data, f.cardId).adjDmg || 0), 0);
        const armB = fg.reduce((s, f) => s + (getStructDef(data, f.cardId).adjArmor || 0), 0);
        const sx = b.x + (b.owner === 1 ? (b.w * TILE / 2 + 12) : -(b.w * TILE / 2 + 12));
        for (let i = 0; i < (c.count || 1); i++) {
          const spawned = spawnUnit(data, state, b.owner, c.unit, sx, b.y, { dmgMult:dmgM, armor:armB }, null, false);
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
        if (data.UNITS[c.unit].vehicle && state.lumber[b.owner] >= 6) {""",
        r"""    if (c.bType === 'barracks' && hasSpawnUnit(data, c.unit)) {
      const cl = adjBldgs(state, b, o => (getStructDef(data, o.cardId)?.adjSpawn || 0) > 0), iv = c.interval || 9.0;
      b.timer += dt * (1 + cl.reduce((s, x) => s + getStructDef(data, x.cardId).adjSpawn, 0)) * bns[b.owner].spawn;
      // a patrol rally ends with the building it guards
      if (b.rallyPoint?.bldgId && !state.buildings.some(o => o.id === b.rallyPoint.bldgId && o.owner === b.owner)) b.rallyPoint = null;
      if (b.timer >= iv) {
        b.timer -= iv;
        const fg = adjBldgs(state, b, o => { const sd = getStructDef(data, o.cardId); return (sd?.adjDmg || 0) > 0 || (sd?.adjArmor || 0) > 0; });
        const dmgM = 1 + fg.reduce((s, f) => s + (getStructDef(data, f.cardId).adjDmg || 0), 0);
        const armB = fg.reduce((s, f) => s + (getStructDef(data, f.cardId).adjArmor || 0), 0);
        const sx = b.x + (b.owner === 1 ? (b.w * TILE / 2 + 12) : -(b.w * TILE / 2 + 12));
        let spawnedVehicle = false;
        for (let i = 0; i < (c.count || 1); i++) {
          const uid = resolveSpawnUnit(data, c.unit);
          if (!uid) continue;
          if (data.UNITS[uid]?.vehicle) spawnedVehicle = true;
          const spawned = spawnUnit(data, state, b.owner, uid, sx, b.y, { dmgMult:dmgM, armor:armB }, null, false);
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
        if (spawnedVehicle && state.lumber[b.owner] >= 6) {""",
    ),
]

changed = False
for idx, (old, new) in enumerate(patches, 1):
    if new in text:
        continue
    if old not in text:
        raise SystemExit(f"Could not find target block #{idx} in sim.js.")
    text = text.replace(old, new, 1)
    changed = True

if changed:
    path.write_bytes(text.replace("\n", nl).encode("utf-8"))
    print("Patched sim.js: structures can now use unit: random (excludes kingdomdragon).")
else:
    print("sim.js is already patched.")