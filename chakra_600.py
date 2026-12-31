#!/usr/bin/env python3
"""Chakra Petch SemiBold (600) for card effects.

Put next to index.html and run, AFTER chakra_text.py:  python chakra_600.py
"""
import sys
from pathlib import Path

EDITS = [
    (b"family=Chakra+Petch:wght@500", b"family=Chakra+Petch:wght@600"),
    (b"'Chakra Petch', var(--px-body); font-weight:500;", b"'Chakra Petch', var(--px-body); font-weight:600;"),
    (b"/* card effect text: Chakra Petch Medium */", b"/* card effect text: Chakra Petch SemiBold */"),
]


def main():
    path = Path(__file__).with_name("index.html")
    if not path.is_file():
        sys.exit("index.html must be next to this script. Nothing was changed.")
    raw = data = path.read_bytes()
    if b"family=Chakra+Petch:wght@600" in raw:
        print("Already patched. Nothing to do.")
        return
    for old, new in EDITS:
        if data.count(old) != 1:
            sys.exit("Run chakra_text.py first. Nothing was changed.")
        data = data.replace(old, new)
    path.with_name("index.html.chakra600.bak").write_bytes(raw)
    path.write_bytes(data)
    print("Card effects are now SemiBold.")


if __name__ == "__main__":
    main()
