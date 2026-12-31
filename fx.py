from pathlib import Path

path = Path("render.js")
raw = path.read_bytes()
nl = "\r\n" if b"\r\n" in raw else "\n"
text = raw.decode("utf-8").replace("\r\n", "\n")

patches = [
    (
        r"""  if ((window.SHOW_TIPS !== false) && state.time < 10 && !state.towerBonus?.[state.myId] && state.mapTowers?.length) {""",
        r"""  if ((window.SHOW_TIPS !== false) && !state.towerBonus?.[state.myId] && state.mapTowers?.length) {""",
    ),
    (
        r"""        const alpha = state.time > 9 ? Math.max(0, 10 - state.time) : 1;""",
        r"""        const alpha = Math.min(1, state.time * 1.5);""",
    ),
]

changed = False
for idx, (old, new) in enumerate(patches, 1):
    if new in text:
        continue
    if old not in text:
        raise SystemExit(f"Could not find target block #{idx} in render.js.")
    text = text.replace(old, new, 1)
    changed = True

if changed:
    path.write_bytes(text.replace("\n", nl).encode("utf-8"))
    print("Patched render.js: monument tip stays visible until you claim a monument.")
else:
    print("render.js is already patched.")