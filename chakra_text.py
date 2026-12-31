#!/usr/bin/env python3
"""Card effect text in Chakra Petch Medium.

Put next to index.html and run:  python chakra_text.py
"""
import sys
from pathlib import Path

ADD = """<link href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@500&display=swap" rel="stylesheet">
<style>
  /* card effect text: Chakra Petch Medium */
  .card.card .cdesc.cdesc { font-family:'Chakra Petch', var(--px-body); font-weight:500; font-size:11.5px; line-height:1.18; }
</style>
"""


def main():
    path = Path(__file__).with_name("index.html")
    if not path.is_file():
        sys.exit("index.html must be next to this script. Nothing was changed.")
    raw = path.read_bytes()
    if b"family=Chakra+Petch" in raw:
        print("Already patched. Nothing to do.")
        return
    if b"</head>" not in raw:
        sys.exit("No </head> found in index.html. Nothing was changed.")
    add = ADD.replace("\n", "\r\n" if b"\r\n" in raw else "\n").encode("utf-8")
    path.with_name("index.html.chakra.bak").write_bytes(raw)
    path.write_bytes(raw.replace(b"</head>", add + b"</head>", 1))
    print("Card effects now use Chakra Petch Medium.")


if __name__ == "__main__":
    main()
