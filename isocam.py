from pathlib import Path

path = Path("render.js")
raw = path.read_bytes()
nl = "\r\n" if b"\r\n" in raw else "\n"
text = raw.decode("utf-8").replace("\r\n", "\n")

old = r"""      for (let i = 0; i < 36; i++) {
        const a = (i / 36) * Math.PI * 2;
        ctx[i ? 'lineTo' : 'moveTo'](pc.x + Math.cos(a) * 250, pc.y + Math.sin(a) * 250);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(167, 139, 250, 0.30)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(167, 139, 250, 0.55)';"""

new = r"""      for (let i = 0; i < 36; i++) {
        const a = (i / 36) * Math.PI * 2;
        ctx[i ? 'lineTo' : 'moveTo'](pc.x + Math.cos(a) * 250, pc.y + Math.sin(a) * 125);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(167, 139, 250, 0.15)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(167, 139, 250, 0.35)';"""

if new in text:
    print("render.js is already patched.")
elif old not in text:
    raise SystemExit("Could not find partner camera circle block in render.js.")
else:
    path.write_bytes(text.replace(old, new, 1).replace("\n", nl).encode("utf-8"))
    print("Patched render.js: isometric 2:1 camera circle at 15% fill opacity.")