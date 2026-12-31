from pathlib import Path

path = Path("sim.js")
raw = path.read_bytes()
nl = "\r\n" if b"\r\n" in raw else "\n"
text = raw.decode("utf-8").replace("\r\n", "\n")

old = r"""        const sx = b.x + (b.owner === 1 ? (b.w * TILE / 2 + 12) : -(b.w * TILE / 2 + 12));
        let spawnedVehicle = false;
        const randomSpawn = isRandomUnitSpec(c.unit);
        for (let i = 0; i < (c.count || 1); i++) {
          const uid = resolveSpawnUnit(data, c.unit);
          if (!uid) continue;
          if (data.UNITS[uid]?.vehicle) spawnedVehicle = true;
          const spawned = spawnUnit(data, state, b.owner, uid, sx, b.y, { dmgMult:dmgM, armor:armB }, null, false);"""

new = r"""        const sx = b.rot ? b.x : (b.x + b.w * TILE / 2 + 12);
        const sy = b.rot ? (b.y + b.h * TILE / 2 + 12) : b.y;
        let spawnedVehicle = false;
        const randomSpawn = isRandomUnitSpec(c.unit);
        for (let i = 0; i < (c.count || 1); i++) {
          const uid = resolveSpawnUnit(data, c.unit);
          if (!uid) continue;
          if (data.UNITS[uid]?.vehicle) spawnedVehicle = true;
          const spawned = spawnUnit(data, state, b.owner, uid, sx, sy, { dmgMult:dmgM, armor:armB }, null, false);"""

if new in text:
    print("sim.js is already patched.")
elif old not in text:
    raise SystemExit("Could not find barracks spawn block in sim.js.")
else:
    path.write_bytes(text.replace(old, new, 1).replace("\n", nl).encode("utf-8"))
    print("Patched sim.js: default structures spawn front-right (+gx), rotated structures spawn front-left (+gy).")