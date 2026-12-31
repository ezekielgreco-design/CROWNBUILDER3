#!/usr/bin/env python3
"""Thicker card effect text: Tomorrow SemiBold (600).

Put next to index.html and run, AFTER card_font.py:  python bolder_text.py
"""
import sys
from pathlib import Path

ADD = """<link href="https://fonts.googleapis.com/css2?family=Tomorrow:wght@600&display=swap" rel="stylesheet">
<style>
  /* thicker card effect text: 500 = medium, 600 = semibold, 700 = bold */
  .card.card .cdesc.cdesc { font-family:'Tomorrow', var(--px-body); font-weight:600; }
</style>
"""


def main():
    path = Path(__file__).with_name("index.html")
    if not path.is_file():
        sys.exit("index.html must be next to this script. Nothing was changed.")
    raw = path.read_bytes()
    if b"family=Tomorrow:wght@600" in raw:
        print("Already patched. Nothing to do.")
        return
    if b"</head>" not in raw:
        sys.exit("No </head> found in index.html. Nothing was changed.")
    add = ADD.replace("\n", "\r\n" if b"\r\n" in raw else "\n").encode("utf-8")
    path.with_name("index.html.bold.bak").write_bytes(raw)
    path.write_bytes(raw.replace(b"</head>", add + b"</head>", 1))
    print("Card effect text is now SemiBold.")


if __name__ == "__main__":
    main()
