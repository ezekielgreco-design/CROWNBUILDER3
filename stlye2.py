#!/usr/bin/env python3
"""Give the shop's Reroll/Close and the gallery's Close the top-bar button style.

Put next to index.html and game.js, run AFTER graveyard_and_gallery.py:
    python style_buttons.py
"""
import sys
from pathlib import Path

EDITS = {
    "index.html": [
        (b'<button class="chunky" id="b-reroll">', b'<button class="btn" id="b-reroll">'),
        (b'<button class="chunky" id="b-shop-close">', b'<button class="btn" id="b-shop-close">'),
        # drop the old gold/red colour overrides
        (b"#b-reroll { --edge:#6b4a0c; background:var(--gold); border-color:#fff3c4; color:#2b1d03; }", b""),
        (b"#b-shop-close { --edge:#8f2438; background:var(--red); border-color:#ffe4e6; color:#3b0610; }", b""),
    ],
    "game.js": [
        (b'<button type="button" style="margin-top:12px;cursor:pointer">Close</button>',
         b'<button type="button" class="btn" style="margin-top:12px">Close</button>'),
    ],
}


def main():
    here = Path(__file__).parent
    results = []
    for name, edits in EDITS.items():
        path = here / name
        if not path.is_file():
            sys.exit(f"File not found: {path}. Nothing was changed.")
        raw = data = path.read_bytes()
        if all(old not in data and (not new or new in data) for old, new in edits):
            continue  # already patched
        for old, new in edits:
            if data.count(old) != 1:
                hint = " Run graveyard_and_gallery.py first." if name == "game.js" else ""
                sys.exit(f"Could not find the expected code in {name}.{hint} Nothing was changed.")
            data = data.replace(old, new)
        results.append((path, raw, data))

    for path, raw, data in results:
        path.with_name(path.name + ".buttons.bak").write_bytes(raw)
        path.write_bytes(data)
    print("Buttons restyled." if results else "Already patched. Nothing to do.")


if __name__ == "__main__":
    main()
