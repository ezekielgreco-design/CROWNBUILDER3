#!/usr/bin/env python3
"""Use the Tomorrow font (Regular) for card effect text.

Put next to index.html and run:  python card_font.py
"""
import sys
from pathlib import Path

ADD = """<link href="https://fonts.googleapis.com/css2?family=Tomorrow:wght@400&display=swap" rel="stylesheet">
<style>
  /* card effect text */
  .card .cdesc { font-family:'Tomorrow', var(--px-body); font-weight:400; }
</style>
"""


def main():
    path = Path(__file__).with_name("index.html")
    if not path.is_file():
        sys.exit("index.html must be next to this script. Nothing was changed.")
    raw = path.read_bytes()
    if b"family=Tomorrow" in raw:
        print("Already patched. Nothing to do.")
        return
    if b"</head>" not in raw:
        sys.exit("No </head> found in index.html. Nothing was changed.")
    add = ADD.replace("\n", "\r\n" if b"\r\n" in raw else "\n").encode("utf-8")
    path.with_name("index.html.font.bak").write_bytes(raw)
    path.write_bytes(raw.replace(b"</head>", add + b"</head>", 1))
    print("Card effects now use Tomorrow.")


if __name__ == "__main__":
    main()
