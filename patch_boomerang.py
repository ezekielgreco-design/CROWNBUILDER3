from pathlib import Path

path = Path("render.js")
raw = path.read_bytes()
nl = "\r\n" if b"\r\n" in raw else "\n"
text = raw.decode("utf-8").replace("\r\n", "\n")

old = """    const x = p.x + q.x - home.x, y = p.y - 10 + q.y - home.y, s = b.o.size / 2, a = now * 18;
    ctx.strokeStyle = b.o.color === 'random' ? `hsl(${(now * 200) % 360},90%,65%)` : b.o.color;
    ctx.lineWidth = Math.max(2, s / 2.5);
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * s, y + Math.sin(a) * s);
    ctx.lineTo(x, y);
    ctx.lineTo(x + Math.cos(a + 1.8) * s, y + Math.sin(a + 1.8) * s);
    ctx.stroke();"""

new = """    const x = p.x + q.x - home.x, y = p.y - 10 + q.y - home.y, s = b.o.size / 2;
    ctx.fillStyle = b.o.color === 'random' ? `hsl(${(now * 200) % 360},90%,65%)` : b.o.color;
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const ang = k * Math.PI / 3;
      const hx = x + Math.cos(ang) * s, hy = y + Math.sin(ang) * s;
      if (k) ctx.lineTo(hx, hy); else ctx.moveTo(hx, hy);
    }
    ctx.closePath();
    ctx.fill();"""

if new in text:
    print("render.js is already patched.")
elif old not in text:
    raise SystemExit("Could not find target drawBooms block in render.js.")
else:
    updated = text.replace(old, new, 1).replace("\n", nl)
    path.write_bytes(updated.encode("utf-8"))
    print("Patched render.js: drawBooms now draws a static regular hexagon.")