from pathlib import Path

path = Path("art.js")
raw = path.read_bytes()
nl = "\r\n" if b"\r\n" in raw else "\n"
text = raw.decode("utf-8").replace("\r\n", "\n")

old_cols = r"""      fg.fillStyle = 'rgba(56, 189, 248, 0.40)';
      fg.beginPath(); fg.moveTo(cx - w, by - h); fg.lineTo(cx, by); fg.lineTo(cx, by - z); fg.lineTo(cx - w, by - h - z); fg.closePath(); fg.fill();
      fg.fillStyle = 'rgba(14, 145, 220, 0.48)';
      fg.beginPath(); fg.moveTo(cx, by); fg.lineTo(cx + w, by - h); fg.lineTo(cx + w, by - h - z); fg.lineTo(cx, by - z); fg.closePath(); fg.fill();
      fg.fillStyle = 'rgba(205, 238, 255, 0.54)';"""

new_cols = r"""      fg.fillStyle = 'rgba(127, 251, 255, 0.42)';
      fg.beginPath(); fg.moveTo(cx - w, by - h); fg.lineTo(cx, by); fg.lineTo(cx, by - z); fg.lineTo(cx - w, by - h - z); fg.closePath(); fg.fill();
      fg.fillStyle = 'rgba(56, 214, 228, 0.50)';
      fg.beginPath(); fg.moveTo(cx, by); fg.lineTo(cx + w, by - h); fg.lineTo(cx + w, by - h - z); fg.lineTo(cx, by - z); fg.closePath(); fg.fill();
      fg.fillStyle = 'rgba(210, 254, 255, 0.56)';"""

if new_cols in text:
    print("art.js already has the #7FFBFF freeze colors.")
elif old_cols in text:
    text = text.replace(old_cols, new_cols, 1)
    path.write_bytes(text.replace("\n", nl).encode("utf-8"))
    print("Updated freeze cube colors in art.js to #7FFBFF cyan.")
else:
    patches = [
        (
            r"""  let terrainLoadVer = 0, spriteVer = 0, poolVer = -1, cachedPools = null, onDropCanvas = null, SHADOW_CVS = null;""",
            r"""  let terrainLoadVer = 0, spriteVer = 0, poolVer = -1, cachedPools = null, onDropCanvas = null, SHADOW_CVS = null, FREEZE_CVS = null;""",
        ),
        (
            r"""  function getShadowSlot() {
    return packAtlas(SMOOTH_ATLAS, '_shadow_', getShadowSprite(), 48, 24, 2);
  }""",
            r"""  function getShadowSlot() {
    return packAtlas(SMOOTH_ATLAS, '_shadow_', getShadowSprite(), 48, 24, 2);
  }

  function getFreezeSprite() {
    if (FREEZE_CVS) return FREEZE_CVS;
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const fg = c.getContext('2d');
    const cube = (cx, by, w, z) => {
      const h = w * 0.5;
      fg.fillStyle = 'rgba(127, 251, 255, 0.42)';
      fg.beginPath(); fg.moveTo(cx - w, by - h); fg.lineTo(cx, by); fg.lineTo(cx, by - z); fg.lineTo(cx - w, by - h - z); fg.closePath(); fg.fill();
      fg.fillStyle = 'rgba(56, 214, 228, 0.50)';
      fg.beginPath(); fg.moveTo(cx, by); fg.lineTo(cx + w, by - h); fg.lineTo(cx + w, by - h - z); fg.lineTo(cx, by - z); fg.closePath(); fg.fill();
      fg.fillStyle = 'rgba(210, 254, 255, 0.56)';
      fg.beginPath(); fg.moveTo(cx, by - h * 2 - z); fg.lineTo(cx + w, by - h - z); fg.lineTo(cx, by - z); fg.lineTo(cx - w, by - h - z); fg.closePath(); fg.fill();
    };
    cube(64, 110, 28, 44);
    cube(36, 115, 12, 19);
    cube(90, 113, 10, 15);
    FREEZE_CVS = c;
    return c;
  }

  function getFreezeSlot() {
    return packAtlas(SMOOTH_ATLAS, '_freeze_', getFreezeSprite(), 128, 128, 2);
  }""",
        ),
        (
            r"""    if (u.slowTimer > 0) {
      const isAir = u.unitId === 'airship';
      const w = Math.max(12, def.r * 1.45), h = w * 0.5, z = Math.max(18, (def.sz || 22) * (isAir ? 0.92 : 0.76));
      const lift = isAir ? 7 : 0, by = iy + 3 - lift;
      g.save();
      g.fillStyle = 'rgba(56, 189, 248, 0.34)';
      g.beginPath(); g.moveTo(ix - w, by - h); g.lineTo(ix, by); g.lineTo(ix, by - z); g.lineTo(ix - w, by - h - z); g.closePath(); g.fill();
      g.fillStyle = 'rgba(14, 165, 233, 0.42)';
      g.beginPath(); g.moveTo(ix, by); g.lineTo(ix + w, by - h); g.lineTo(ix + w, by - h - z); g.lineTo(ix, by - z); g.closePath(); g.fill();
      g.fillStyle = 'rgba(186, 230, 253, 0.46)';
      g.beginPath(); g.moveTo(ix, by - h * 2 - z); g.lineTo(ix + w, by - h - z); g.lineTo(ix, by - z); g.lineTo(ix - w, by - h - z); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(224, 242, 254, 0.85)'; g.lineWidth = 1.1;
      g.beginPath();
      g.moveTo(ix, by - h * 2 - z); g.lineTo(ix + w, by - h - z); g.lineTo(ix, by - z); g.lineTo(ix - w, by - h - z); g.closePath();
      g.moveTo(ix - w, by - h - z); g.lineTo(ix - w, by - h); g.lineTo(ix, by); g.lineTo(ix + w, by - h); g.lineTo(ix + w, by - h - z);
      g.moveTo(ix, by - z); g.lineTo(ix, by);
      g.stroke();
      g.restore();
    }""",
            r"""    if (u.slowTimer > 0) {
      const isAir = u.unitId === 'airship';
      const w = Math.max(12, def.r * 1.45), z = Math.max(18, (def.sz || 22) * (isAir ? 0.92 : 0.76));
      const lift = isAir ? 7 : 0, by = iy + 3 - lift;
      const sx = w / 28, sy = (w + z) / 72;
      const dx = Math.round(ix - 64 * sx), dy = Math.round(by - 110 * sy);
      const dw = Math.round(128 * sx), dh = Math.round(128 * sy);
      const fzSlot = getFreezeSlot();
      g.imageSmoothingEnabled = true;
      if (fzSlot) g.drawImage(fzSlot.cvs, fzSlot.sx, fzSlot.sy, fzSlot.sw, fzSlot.sh, dx, dy, dw, dh);
      else g.drawImage(getFreezeSprite(), dx, dy, dw, dh);
    }""",
        ),
    ]
    for idx, (old, new) in enumerate(patches, 1):
        if old not in text:
            raise SystemExit(f"Could not find target block #{idx} in art.js.")
        text = text.replace(old, new, 1)
    path.write_bytes(text.replace("\n", nl).encode("utf-8"))
    print("Patched art.js: cached 3-cube #7FFBFF cyan freeze sprite.")