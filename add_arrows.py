#!/usr/bin/env python3
"""Adds flashing tutorial arrows to game.js (hand, shop button, resources).

Usage:  python add_arrows.py [path/to/game.js]
"""
import shutil
import sys
from pathlib import Path

MARKER = "// --- tutorial arrows ---"
ANCHOR = "function completeTutStep(step) {"

ARROW_JS = r"""// --- tutorial arrows ---
const tutArrow = document.createElement('div');
tutArrow.style.cssText = 'position:fixed;left:0;top:0;width:40px;height:48px;z-index:46;pointer-events:none;display:none';
tutArrow.innerHTML = '<svg width="40" height="48" viewBox="0 0 40 48" style="display:block;overflow:visible;filter:drop-shadow(0 0 6px #38bdf8)"><path d="M13 2H27V24H37L20 46L3 24H13Z" fill="#38bdf8" stroke="#e0f2fe" stroke-width="2.5"/></svg>';
document.body.appendChild(tutArrow);
tutArrow.firstChild.animate?.([{ opacity:1 }, { opacity:0.2 }], { duration:450, direction:'alternate', iterations:Infinity, easing:'ease-in-out' });

// tutorial step -> what to point at; steps not listed (pan, zoom, draw bar) get no arrow
const TUT_ARROWS = {
  0: { find: () => document.querySelectorAll('#hand-row .card'), below:false },
  3: { find: () => document.querySelectorAll('#b-shop'), below:false },
  4: { find: () => document.querySelectorAll('#topbar [data-res-key]'), below:true }
};

function placeTutArrow() {
  requestAnimationFrame(placeTutArrow);
  const target = TUT_ARROWS[tutStep];
  const covered = [...document.querySelectorAll('.modal')].some(m => getComputedStyle(m).display !== 'none');
  const rects = target && tipsEnabled && !tutDoneAt && !covered && tutBox.style.display !== 'none'
    ? [...target.find()].map(el => el.getBoundingClientRect()).filter(r => r.width && r.height) : [];
  if (!rects.length) { tutArrow.style.display = 'none'; return; }
  const left = Math.min(...rects.map(r => r.left)), right = Math.max(...rects.map(r => r.right));
  const bob = Math.abs(Math.sin(performance.now() / 260)) * 8;
  const y = target.below
    ? Math.max(...rects.map(r => r.bottom)) + 6 + bob
    : Math.min(...rects.map(r => r.top)) - 54 - bob;
  tutArrow.style.display = 'block';
  tutArrow.style.transform = `translate(${(left + right) / 2 - 20}px, ${y}px) rotate(${target.below ? 180 : 0}deg)`;
}
requestAnimationFrame(placeTutArrow);

"""


def main():
    path = Path(sys.argv[1] if len(sys.argv) > 1 else "game.js")
    if not path.is_file():
        sys.exit(f"Can't find {path}. Run this next to game.js or pass its path.")
    src = path.read_bytes().decode("utf-8")
    if MARKER in src:
        sys.exit("Arrows are already installed; nothing changed.")
    if src.count(ANCHOR) != 1:
        sys.exit("Couldn't find the tutorial code in game.js; nothing changed.")
    newline = "\r\n" if "\r\n" in src else "\n"
    backup = path.with_name(path.name + ".bak")
    shutil.copy2(path, backup)
    path.write_bytes(src.replace(ANCHOR, ARROW_JS.replace("\n", newline) + ANCHOR).encode("utf-8"))
    print(f"Added tutorial arrows to {path} (backup: {backup.name})")


if __name__ == "__main__":
    main()
