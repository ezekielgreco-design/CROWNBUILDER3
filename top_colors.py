#!/usr/bin/env python3
"""White resource text; cyan selected game mode and PAUSED notice.

Put next to index.html and render.js, then run:  python top_colors.py
"""
import sys
from pathlib import Path

CSS = """<style>
  /* top bar colors */
  #topbar .pill:not(#pill-wave), #topbar .pill:not(#pill-wave) * { color:#fff !important; }
  #topbar .btn.mode.selected { background:var(--cyn); }
</style>
"""
PAUSE = [
    (b"ctx.strokeStyle = '#f5c451'; ctx.lineWidth = 2; ctx.strokeRect(viewW / 2 - 90, py",
     b"ctx.strokeStyle = '#67e8f9'; ctx.lineWidth = 2; ctx.strokeRect(viewW / 2 - 90, py"),
    (b"ctx.fillStyle = '#f5c451'; ctx.font = '22px \"Jersey 10\"",
     b"ctx.fillStyle = '#67e8f9'; ctx.font = '22px \"Jersey 10\""),
]


def main():
    here = Path(__file__).parent
    hp, rp = here / "index.html", here / "render.js"
    if not hp.is_file() or not rp.is_file():
        sys.exit("index.html and render.js must be next to this script. Nothing was changed.")
    html, render = hp.read_bytes(), rp.read_bytes()
    if b"/* top bar colors */" in html:
        print("Already patched. Nothing to do.")
        return
    new_render = render
    for old, new in PAUSE:
        if new_render.count(old) != 1:
            sys.exit("Could not find the PAUSED drawing code in render.js. Nothing was changed.")
        new_render = new_render.replace(old, new)
    if b"</head>" not in html:
        sys.exit("No </head> found in index.html. Nothing was changed.")
    css = CSS.replace("\n", "\r\n" if b"\r\n" in html else "\n").encode("utf-8")
    for path, raw, data in ((hp, html, html.replace(b"</head>", css + b"</head>", 1)),
                            (rp, render, new_render)):
        path.with_name(path.name + ".topcolors.bak").write_bytes(raw)
        path.write_bytes(data)
    print("Top bar and pause colors updated.")


if __name__ == "__main__":
    main()
