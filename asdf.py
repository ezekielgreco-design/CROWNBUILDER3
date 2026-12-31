from pathlib import Path

def patch_text(path, old, new, label):
    raw = path.read_bytes()
    nl = "\r\n" if b"\r\n" in raw else "\n"
    text = raw.decode("utf-8").replace("\r\n", "\n")
    if new in text:
        print(f"{label}: already patched.")
        return
    if old not in text:
        raise SystemExit(f"Could not find target block in {path} ({label}).")
    path.write_bytes(text.replace(old, new, 1).replace("\n", nl).encode("utf-8"))
    print(f"{label}: patched.")

# 1. Enable rally on upgrades in upgrades.js
patch_text(
    Path("upgrades.js"),
    r"""  u.dmg += Math.round(now.dmg - was.dmg);
  u.armor += now.armor - was.armor;
}""",
    r"""  u.dmg += Math.round(now.dmg - was.dmg);
  u.armor += now.armor - was.armor;
  if (now.rally > was.rally) u.rallyPending = true;
}""",
    "upgrades.js (rally)",
)

# 2. Update the rally note in modsbuilder.html if present
mb = Path("modsbuilder.html")
if mb.exists():
    raw = mb.read_bytes()
    nl = "\r\n" if b"\r\n" in raw else "\n"
    txt = raw.decode("utf-8").replace("\r\n", "\n")
    old_note = r"""  { id:'rally', cat:'Auras & Synergy', label:'Rally Radius (rally)', kind:'num', def:'40', pct:false,
    desc:'Increases the rally buff radius (+15 SHD, +15% Speed) for units that have base rally > 0.',
    note:'Only triggers on units that already have rally > 0 in units.csv (rallyPending is set before upgrades apply).' },"""
    new_note = r"""  { id:'rally', cat:'Auras & Synergy', label:'Rally Radius (rally)', kind:'num', def:'150', pct:false,
    desc:'Grants a rally pulse (+15 SHD, +15% Speed to nearby allies) on spawn and when picked, or expands existing rally radius.' },"""
    if old_note in txt:
        mb.write_bytes(txt.replace(old_note, new_note, 1).replace("\n", nl).encode("utf-8"))
        print("modsbuilder.html (rally note): updated.")

# 3. Fix thorns:15% -> thorns:15 and add gilded_tempest in data/upgrades.csv
csv_path = Path("data/upgrades.csv") if Path("data/upgrades.csv").exists() else Path("upgrades.csv")
if not csv_path.exists():
    raise SystemExit("Could not find data/upgrades.csv or upgrades.csv.")

raw = csv_path.read_bytes()
nl = "\r\n" if b"\r\n" in raw else "\n"
csv_text = raw.decode("utf-8").replace("\r\n", "\n")

old_thorns = "thorns,Thorns,common,5,thorns:15%,,,Reflects 15% DMG back at melee attackers.,,"
new_thorns = "thorns,Thorns,common,5,thorns:15,,,Reflects 15% DMG back at melee attackers.,,"
if old_thorns in csv_text:
    csv_text = csv_text.replace(old_thorns, new_thorns, 1)
    print(f"{csv_path}: fixed thorns:15% -> thorns:15.")
elif new_thorns in csv_text:
    print(f"{csv_path}: thorns already fixed.")
else:
    raise SystemExit(f"Could not find thorns row in {csv_path}.")

gilded_row = r"""gilded_tempest,Gilded Tempest,legendary,15,boomerang:2|boomDmg:15|boomRange:170|boomCd:1.0|boomSize:14|boomColor:#f8fe9f|spd:15%|gain:gold:0.8,,,"Fuses Gambler's Coin & Swift: throws 2 extra giant 15 DMG gold coins every 1s and earns 1.5 gold/s.",,gamblerscoinup+feather"""

existing_ids = {line.split(",", 1)[0].strip() for line in csv_text.splitlines() if line.strip()}
lines = csv_text.rstrip("\n").split("\n")
if "gilded_tempest" in existing_ids:
    print(f"{csv_path}: gilded_tempest already present.")
else:
    lines.append(gilded_row)
    print(f"{csv_path}: added gilded_tempest.")

csv_path.write_bytes((nl.join(lines) + nl).encode("utf-8"))