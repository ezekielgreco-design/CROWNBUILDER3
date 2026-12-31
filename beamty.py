from pathlib import Path

path = Path("sim.js")
raw = path.read_bytes()
nl = "\r\n" if b"\r\n" in raw else "\n"
text = raw.decode("utf-8").replace("\r\n", "\n")

old = r"""  if (String(cardId).split('#')[0].toLowerCase() === 'gembeam') {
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
    }"""

new = r"""  if (String(cardId).split('#')[0].toLowerCase() === 'gembeam') {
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
    }"""

if new in text:
    print("sim.js is already patched.")
elif old not in text:
    raise SystemExit("Could not find gembeam target block in sim.js (run patch_beams.py first).")
else:
    path.write_bytes(text.replace(old, new, 1).replace("\n", nl).encode("utf-8"))
    print("Patched sim.js: gembeam now targets highest HP (nearest on tie).")