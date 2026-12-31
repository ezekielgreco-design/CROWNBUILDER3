from pathlib import Path

ROOT = Path(__file__).resolve().parent
path = ROOT / "sim.js"
raw = path.read_text(encoding="utf-8")
eol = "\r\n" if "\r\n" in raw else "\n"
text = raw.replace("\r\n", "\n")

patches = [
    (
        "Uncap patrol scan radius",
        "Math.max(260, def.range)",
        "const cand = scanTarget(state, u, uById, pb.x, pb.y, 260, dt);",
        "const cand = scanTarget(state, u, uById, pb.x, pb.y, Math.max(260, def.range), dt);",
    ),
    (
        "Uncap unit & building auto-acquire scan radii",
        "Math.max((state.peaceful[u.owner] || isResting) ? 150 : 240, def.range)",
        "const scanR = isIdleWorker ? 95 : ((state.peaceful[u.owner] || isResting) ? 150 : 240);",
        "const scanR = isIdleWorker ? 95 : Math.max((state.peaceful[u.owner] || isResting) ? 150 : 240, def.range);",
    ),
    (
        "Uncap enemy building scan radius",
        "def.range > 195 ? def.range + 40 : 195",
        "tgt = scanEnemyBldg(state, u, bById, byOwn, u.x, u.y, 195, dt);",
        "tgt = scanEnemyBldg(state, u, bById, byOwn, u.x, u.y, def.range > 195 ? def.range + 40 : 195, dt);",
    ),
]

changed = False
for label, done, old, new in patches:
    if done in text:
        print(f"[SKIP] {label}")
    elif text.count(old) == 1:
        text = text.replace(old, new, 1)
        changed = True
        print(f"[OK]   {label}")
    else:
        print(f"[MISS] {label}")

if changed:
    path.write_text(text.replace("\n", eol), encoding="utf-8")
print("Done! Hard-refresh your browser (Ctrl+Shift+R).")