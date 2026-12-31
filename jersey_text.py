#!/usr/bin/env python3
"""Card effect text in Jersey 10, back under the CRT scanlines.

Put next to index.html and run:  python jersey_text.py
"""
import sys
from pathlib import Path

ADD = """<style>
  /* jersey effect text, under the scanline overlay (z-index 6) */
  .card.card .cdesc.cdesc { font-family:var(--px-head); font-weight:400; font-size:15px; line-height:1.05; position:relative; z-index:4; }
</style>
"""


def main():
    path = Path(__file__).with_name("index.html")
    if not path.is_file():
        sys.exit("index.html must be next to this script. Nothing was changed.")
    raw = path.read_bytes()
    if b"jersey effect text" in raw:
        print("Already patched. Nothing to do.")
        return
    if b"</head>" not in raw:
        sys.exit("No </head> found in index.html. Nothing was changed.")
    add = ADD.replace("\n", "\r\n" if b"\r\n" in raw else "\n").encode("utf-8")
    path.with_name("index.html.jersey.bak").write_bytes(raw)
    path.write_bytes(raw.replace(b"</head>", add + b"</head>", 1))
    print("Card effects now use Jersey 10, under the scanlines.")


if __name__ == "__main__":
    main()
