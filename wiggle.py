#!/usr/bin/env python3
"""Halve the graveyard icon again and wiggle the graveyard and deck on hover.

Put next to index.html and game.js, run AFTER graveyard_and_gallery.py:
    python wiggle.py
"""
import sys
from pathlib import Path

CSS = b"""  /* gentle one-off wiggle when hovering the deck or graveyard */
  @keyframes pile-wiggle { 25% { rotate:-5deg; } 50% { rotate:4deg; } 75% { rotate:-2deg; } }
  #graveyard-pile img, #deck-pile img { transform-origin:50% 80%; }
  #graveyard-pile:hover img, #deck-pile:hover img { animation:pile-wiggle 0.45s ease-in-out; }
  @media (prefers-reduced-motion: reduce) { #graveyard-pile:hover img, #deck-pile:hover img { animation:none; } }
"""
EDITS = [(b"width:98px;height:98px", b"width:49px;height:49px"),
         (b"var(--deck-w, 150px) - 98px", b"var(--deck-w, 150px) - 49px")]


def main():
    here = Path(__file__).parent
    hp, gp = here / "index.html", here / "game.js"
    if not hp.is_file() or not gp.is_file():
        sys.exit("index.html and game.js must be next to this script. Nothing was changed.")
    html, game = hp.read_bytes(), gp.read_bytes()
    if b"pile-wiggle" in html:
        print("Already patched. Nothing to do.")
        return
    new_game = game
    for old, new in EDITS:
        if new_game.count(old) != 1:
            sys.exit("Run graveyard_and_gallery.py first. Nothing was changed.")
        new_game = new_game.replace(old, new)
    if b"</style>" not in html:
        sys.exit("No </style> found in index.html. Nothing was changed.")

    css = CSS.replace(b"\n", b"\r\n") if b"\r\n" in html else CSS
    for path, raw, data in ((hp, html, html.replace(b"</style>", css + b"</style>", 1)),
                            (gp, game, new_game)):
        path.with_name(path.name + ".wiggle.bak").write_bytes(raw)
        path.write_bytes(data)
    print("Graveyard halved and hover wiggle added.")


if __name__ == "__main__":
    main()
