#!/usr/bin/env python3
"""Lift card effect text above the CRT scanlines.

Put next to index.html and run:  python lift_text.py
"""
import sys
from pathlib import Path

ADD = """<style>
  /* effect text sits above the scanline overlay (z-index 6) */
  .card.card .cdesc.cdesc { position:relative; z-index:7; }
</style>
"""


def main():
    path = Path(__file__).with_name("index.html")
    if not path.is_file():
        sys.exit("index.html must be next to this script. Nothing was changed.")
    raw = path.read_bytes()
    if b".card.card .cdesc.cdesc" in raw:
        print("A lift rule is already there. Nothing to do.")
        return
    if b"</head>" not in raw:
        sys.exit("No </head> found in index.html. Nothing was changed.")
    add = ADD.replace("\n", "\r\n" if b"\r\n" in raw else "\n").encode("utf-8")
    path.with_name("index.html.lift.bak").write_bytes(raw)
    path.write_bytes(raw.replace(b"</head>", add + b"</head>", 1))
    print("Card effect text lifted above the scanlines.")


if __name__ == "__main__":
    main()
