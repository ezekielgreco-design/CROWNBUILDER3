#!/usr/bin/env python3
"""Make Reroll/Close 10% bigger: gold Reroll, #FF5870 Close (shop and gallery).

Put next to index.html and game.js, run AFTER style_buttons.py:
    python color_buttons.py
"""
import sys
from pathlib import Path

CSS = b"""  /* shop + gallery buttons: 10% bigger than .btn */
  #b-reroll, #b-shop-close, #b-pile-close { font-size:16.5px; padding:3.3px 11px; }
  #b-reroll { background:var(--gold); border-color:#fff3c4; color:#2b1d03; }
  #b-shop-close, #b-pile-close { background:#FF5870; border-color:#ffe4e6; color:#3b0610; }
  #b-reroll:hover, #b-shop-close:hover, #b-pile-close:hover { filter:brightness(1.12); }
"""
OLD = b'<button type="button" class="btn" style="margin-top:12px">Close</button>'
NEW = b'<button type="button" class="btn" id="b-pile-close" style="margin-top:12px">Close</button>'


def main():
    here = Path(__file__).parent
    hp, gp = here / "index.html", here / "game.js"
    if not hp.is_file() or not gp.is_file():
        sys.exit("index.html and game.js must be next to this script. Nothing was changed.")
    html, game = hp.read_bytes(), gp.read_bytes()
    if b"#b-pile-close {" in html or b"#b-shop-close, #b-pile-close" in html:
        print("Already patched. Nothing to do.")
        return
    if game.count(OLD) != 1 or b'class="btn" id="b-reroll"' not in html or html.count(b"</style>") < 1:
        sys.exit("Run style_buttons.py first. Nothing was changed.")

    css = CSS.replace(b"\n", b"\r\n") if b"\r\n" in html else CSS
    for path, raw, data in ((hp, html, html.replace(b"</style>", css + b"</style>", 1)),
                            (gp, game, game.replace(OLD, NEW))):
        path.with_name(path.name + ".colors.bak").write_bytes(raw)
        path.write_bytes(data)
    print("Buttons recolored and resized.")


if __name__ == "__main__":
    main()
