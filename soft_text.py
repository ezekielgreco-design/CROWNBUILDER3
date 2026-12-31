#!/usr/bin/env python3
"""Card effect text at 85% opacity (the box behind it stays solid).

Put next to index.html and run:  python soft_text.py
"""
import sys
from pathlib import Path

ADD = """<style>
  /* soften effect text only */
  .card .cdesc > span { opacity:0.85; }
</style>
"""


def main():
    path = Path(__file__).with_name("index.html")
    if not path.is_file():
        sys.exit("index.html must be next to this script. Nothing was changed.")
    raw = path.read_bytes()
    if b"soften effect text only" in raw:
        print("Already patched. Nothing to do.")
        return
    if b"</head>" not in raw:
        sys.exit("No </head> found in index.html. Nothing was changed.")
    add = ADD.replace("\n", "\r\n" if b"\r\n" in raw else "\n").encode("utf-8")
    path.with_name("index.html.soft.bak").write_bytes(raw)
    path.write_bytes(raw.replace(b"</head>", add + b"</head>", 1))
    print("Card effect text is now 85% opacity.")


if __name__ == "__main__":
    main()
