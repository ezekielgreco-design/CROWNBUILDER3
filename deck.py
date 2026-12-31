#!/usr/bin/env python3
"""Keep the deck counter still while panning; slow, continuous hover wiggle.

Put next to index.html and game.js, run AFTER wiggle.py:
    python deck_hover_fix.py
"""
import sys
from pathlib import Path

SWAY = "translate(calc(var(--drag-x, 0px) * 0.32), calc(var(--drag-y, 0px) * 0.32)) rotate(calc(var(--lean, 0deg) * 0.25)) "

GAME = [
    # the container (which holds the counter) no longer sways
    ("transform:" + SWAY + "scale(var(--ui, 1)) translateY(26%)",
     "transform:scale(var(--ui, 1)) translateY(26%)"),
    # ...the card layers take over that sway themselves
    ("transform:translate(calc(${-off}px + var(--drag-x, 0px) * ${p.toFixed(2)}),calc(${-off}px + var(--drag-y, 0px) * ${p.toFixed(2)})) rotate(calc(var(--lean, 0deg) * ${(p * 0.9).toFixed(2)}))",
     "transform-origin:bottom right;transform:translate(calc(${-off}px + var(--drag-x, 0px) * 0.32 / var(--ui, 1) + var(--drag-x, 0px) * ${p.toFixed(2)}),calc(${-off}px + var(--drag-y, 0px) * 0.32 / var(--ui, 1) + var(--drag-y, 0px) * ${p.toFixed(2)})) rotate(calc(var(--lean, 0deg) * ${(0.25 + p * 0.9).toFixed(2)}))"),
    # counter stays drawn on top of a card that swings into it
    ("const badge = `<div style=\"position:absolute;",
     "const badge = `<div style=\"z-index:2;position:absolute;"),
    # the EMPTY placeholder keeps swaying like before
    ("border:2px dashed var(--bd);background:rgba(9,14,26,0.55);",
     "transform:" + SWAY.strip() + ";border:2px dashed var(--bd);background:rgba(9,14,26,0.55);"),
]

HTML = [
    ("@keyframes pile-wiggle { 25% { rotate:-5deg; } 50% { rotate:4deg; } 75% { rotate:-2deg; } }",
     "@keyframes pile-wiggle { 0%, 100% { rotate:0deg; } 25% { rotate:-4deg; } 75% { rotate:4deg; } }"),
    ("#graveyard-pile:hover img, #deck-pile:hover img { animation:pile-wiggle 0.45s ease-in-out; }",
     "#graveyard-pile:hover img, #deck-pile:hover > div:last-child img { animation:pile-wiggle 1.2s ease-in-out infinite; }"),
    ("#graveyard-pile:hover img, #deck-pile:hover img { animation:none; }",
     "#graveyard-pile:hover img, #deck-pile:hover > div:last-child img { animation:none; }"),
]


def main():
    here = Path(__file__).parent
    results = []
    page = here / "index.html"
    if page.is_file() and b"pile-wiggle 1.2s" in page.read_bytes():
        print("Already patched. Nothing to do.")
        return
    for name, edits in (("game.js", GAME), ("index.html", HTML)):
        path = here / name
        if not path.is_file():
            sys.exit(f"File not found: {path}. Nothing was changed.")
        raw = path.read_bytes()
        text = raw.decode("utf-8")
        for old, new in edits:
            if text.count(old) != 1:
                sys.exit(f"Could not find expected code in {name}. Run wiggle.py first. Nothing was changed.")
            text = text.replace(old, new)
        results.append((path, raw, text.encode("utf-8")))

    for path, raw, data in results:
        path.with_name(path.name + ".hover.bak").write_bytes(raw)
        path.write_bytes(data)
    print("Deck counter and wiggle updated.")


if __name__ == "__main__":
    main()
