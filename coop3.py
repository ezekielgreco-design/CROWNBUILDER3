from pathlib import Path

path = Path("server.js")
raw = path.read_bytes()
nl = "\r\n" if b"\r\n" in raw else "\n"
text = raw.decode("utf-8").replace("\r\n", "\n")

old = r"""    if (ext === '.csv' || ext === '.json') headers['Cache-Control'] = 'no-cache';"""
new = r"""    if (['.html', '.js', '.css', '.csv', '.json'].includes(ext)) headers['Cache-Control'] = 'no-cache';"""

if new in text:
    print("server.js is already patched.")
elif old not in text:
    raise SystemExit("Could not find Cache-Control line in server.js.")
else:
    path.write_bytes(text.replace(old, new, 1).replace("\n", nl).encode("utf-8"))
    print("Patched server.js: added Cache-Control: no-cache for html/js/css.")