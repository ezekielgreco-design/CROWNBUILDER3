from pathlib import Path

path = Path("modsbuilder.html")
raw = path.read_bytes()
nl = "\r\n" if b"\r\n" in raw else "\n"
text = raw.decode("utf-8").replace("\r\n", "\n")

old1 = r"""  { id:'r', cat:'Combat & Core', label:'Hitbox Radius (r)', kind:'num', def:'3', pct:false,
    desc:'Collision/hitbox radius in pixels (ground clamping caps effective wall radius at 9).' },"""

new1 = r"""  { id:'r', cat:'Combat & Core', label:'Hitbox Radius (r)', kind:'num', def:'3', pct:false,
    desc:'Collision/hitbox radius in pixels (ground clamping caps effective wall radius at 9).' },
  { id:'oh', cat:'Combat & Core', label:'Shield / Overhealth (oh)', kind:'num', def:'20', pct:false,
    desc:'Grants Shield (SHD) on spawn and immediately adds the delta to living copies.',
    note:'Use a flat number (base units without oh treat % as 0).' },
  { id:'thorns', cat:'Combat & Core', label:'Thorns % (thorns)', kind:'num', def:'25', pct:false,
    desc:'Reflects this percentage of incoming melee damage back at the attacker.' },
  { id:'knockback', cat:'Combat & Core', label:'Knockback (knockback)', kind:'num', def:'18', pct:false,
    desc:'Pushes hit ground targets away by this many pixels (0.5x on titans, 0.35x on bosses).' },
  { id:'critChance', cat:'Combat & Core', label:'Crit Chance % (critChance)', kind:'num', def:'25', pct:false,
    desc:'Critical hit chance percentage (default is 10% if unset).',
    note:'First critChance mod replaces the default 10%; additional critChance mods stack additively.' },
  { id:'critDmg', cat:'Combat & Core', label:'Crit Bonus Damage % (critDmg)', kind:'num', def:'100', pct:false,
    desc:'Extra percentage damage dealt on critical hits (default is +50% if unset).',
    note:'First critDmg mod replaces the default 50%; additional critDmg mods stack additively.' },"""

old2 = r"""  { id:'altChain', cat:'2nd Attack (Timer)', label:'2nd Attack Chain (altChain)', kind:'num', def:'2', pct:false,
    desc:'Number of Chain Lightning bounces for the secondary projectile.' }
];"""

new2 = r"""  { id:'altChain', cat:'2nd Attack (Timer)', label:'2nd Attack Chain (altChain)', kind:'num', def:'2', pct:false,
    desc:'Number of Chain Lightning bounces for the secondary projectile.' },

  // Auras & Synergy
  { id:'empowerarrows', cat:'Auras & Synergy', label:'Empower Arrows (empowerarrows)', kind:'num', def:'20', pct:false,
    desc:'While alive, adds +DMG and +AoE radius to arrow spells (Hail of Arrows, Fire Arrows, Elven Arrows). Also accepts true (= 20).' },
  { id:'empowergems', cat:'Auras & Synergy', label:'Empower Gems (empowergems)', kind:'num', def:'20', pct:false,
    desc:'While alive, adds +DMG and +AoE radius to gem spells (Fire, Ice, Lightning, Water Gem). Also accepts true (= 20).' },
  { id:'auraHeal', cat:'Auras & Synergy', label:'Medic Aura Heal/s (auraHeal)', kind:'num', def:'10', pct:false,
    desc:'Heals nearby friendly units by this amount every second.' },
  { id:'auraRad', cat:'Auras & Synergy', label:'Medic Aura Radius (auraRad)', kind:'num', def:'150', pct:false,
    desc:'Radius in pixels for auraHeal (default is 110 if unset).',
    note:'First auraRad mod replaces the default 110; additional auraRad mods stack additively.' },
  { id:'soulbound', cat:'Auras & Synergy', label:'Soulbound (soulbound)', kind:'bool', def:'true',
    desc:'When true, the unit card returns directly to your hand on death (if hand < 15) instead of the discard pile.' },
  { id:'rally', cat:'Auras & Synergy', label:'Rally Radius (rally)', kind:'num', def:'40', pct:false,
    desc:'Increases the rally buff radius (+15 SHD, +15% Speed) for units that have base rally > 0.',
    note:'Only triggers on units that already have rally > 0 in units.csv (rallyPending is set before upgrades apply).' },
  { id:'rallyDur', cat:'Auras & Synergy', label:'Rally Duration (rallyDur)', kind:'num', def:'4', pct:false,
    desc:'Increases the rally speed buff duration in seconds (default 8s on base rally units).' }
];"""

old3 = r"""  if (find('projColor') && /^\d/.test(find('projColor').val)) warns.push('projColor starts with a digit — use #rrggbb or a CSS color name instead of 0x....');"""

new3 = r"""  if (find('projColor') && /^\d/.test(find('projColor').val)) warns.push('projColor starts with a digit — use #rrggbb or a CSS color name instead of 0x....');
  if (has('auraRad') && !has('auraHeal')) warns.push('auraRad only applies when the unit has auraHeal > 0 (either naturally or via an auraHeal mod).');"""

if all(n in text for n in (new1, new2, new3)):
    print("modsbuilder.html is already patched.")
else:
    for idx, (old, new) in enumerate([(old1, new1), (old2, new2), (old3, new3)], 1):
        if new in text:
            continue
        if old not in text:
            raise SystemExit(f"Could not find target block #{idx} in modsbuilder.html.")
        text = text.replace(old, new, 1)
    path.write_bytes(text.replace("\n", nl).encode("utf-8"))
    print("Patched modsbuilder.html with all missing upgrade mods.")