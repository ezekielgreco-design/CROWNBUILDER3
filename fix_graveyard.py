#!/usr/bin/env python3
"""Shrink the graveyard icon, smooth it, and move its counter above it.

Usage: put this next to game.js and run  python fix_graveyard.py
       (or:  python fix_graveyard.py path/to/game.js)
"""
import sys
from pathlib import Path

BADGE = ("position:absolute;left:50%;top:-38px;transform:translateX(-50%);"
         "background:rgba(9,14,26,0.94);border:2px solid var(--bd-hi);padding:2px 9px;"
         "color:var(--cyn);font:700 13px 'Quantico',monospace;white-space:nowrap;"
         "box-shadow:3px 3px 0 rgba(0,0,0,0.75)")


def swap(line, old, new):
    if line.count(old) != 1:
        sys.exit(f"Could not find the expected code: {old!r}. Nothing was changed.")
    return line.replace(old, new)


def main():
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).with_name("game.js")
    if not path.is_file():
        sys.exit(f"File not found: {path}")

    original = path.read_bytes()
    lines = original.decode("utf-8").split("\n")  # keeps Windows line endings intact

    def find(prefix):
        hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
        if len(hits) != 1:
            sys.exit(f"Expected one line starting with {prefix!r}. Nothing was changed.")
        return hits[0]

    box, inner = find("gy.style.cssText ="), find("gy.innerHTML =")
    if "width:98px;height:98px" in lines[box]:
        print("Already patched. Nothing to do.")
        return

    # 1. half size (196px -> 98px)
    lines[box] = swap(lines[box], "width:196px;height:196px", "width:98px;height:98px")

    # 2. smooth sprite scaling
    lines[inner] = swap(lines[inner], "image-rendering:pixelated", "image-rendering:auto")

    # 3. counter above the icon, styled like the deck counter
    head, found, rest = lines[inner].partition('<span id="u-disc" style="')
    style, found_end, tail = rest.partition('">0</span>')
    if not (found and found_end):
        sys.exit("Could not find the graveyard counter. Nothing was changed.")
    lines[inner] = head + found + BADGE + found_end + tail

    backup = path.with_name(path.name + ".bak")
    backup.write_bytes(original)
    path.write_bytes("\n".join(lines).encode("utf-8"))
    print(f"Patched {path} (backup saved as {backup.name})")


if __name__ == "__main__":
    main()
