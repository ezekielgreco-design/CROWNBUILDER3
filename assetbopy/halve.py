import sys
from pathlib import Path
from PIL import Image

src = Path(sys.argv[1]).resolve()
dst = src.with_name(src.name + "_half")

for f in src.rglob("*"):
    if f.suffix.lower() not in {".png", ".jpg", ".jpeg", ".webp"}:
        continue
    im = Image.open(f)
    w, h = im.size
    out = dst / f.relative_to(src)
    out.parent.mkdir(parents=True, exist_ok=True)

    if w < 220 and h < 220:
        out.write_bytes(f.read_bytes())
        continue

    if w % 2 or h % 2:
        print(f"odd size, check: {f} ({w}x{h})")
    if im.mode == "P":
        im = im.convert("RGBA")
    im.resize((w // 2 or 1, h // 2 or 1), Image.LANCZOS).save(out, quality=90)