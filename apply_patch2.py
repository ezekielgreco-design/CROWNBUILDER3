from pathlib import Path

ROOT = Path(__file__).resolve().parent


def patch_file(filename, patches, optional=False):
    path = ROOT / filename
    if not path.exists():
        print(f"[{'SKIP' if optional else 'MISS'}] {filename} (file not found)")
        return

    raw = path.read_text(encoding="utf-8")
    eol = "\r\n" if "\r\n" in raw else "\n"
    text = raw.replace("\r\n", "\n")
    changed = False

    for p in patches:
        label = p["label"]
        done = p["done"]
        old = p["old"]
        new = p["new"]

        if done in text:
            print(f"  [SKIP] {filename}: {label} (already applied)")
            continue
        if old not in text:
            print(f"  [MISS] {filename}: {label} (pattern not found)")
            continue
        cnt = text.count(old)
        if cnt != 1:
            print(f"  [WARN] {filename}: {label} (matched {cnt} times, skipped)")
            continue

        text = text.replace(old, new, 1)
        changed = True
        print(f"  [OK]   {filename}: {label}")

    if changed:
        path.write_text(text.replace("\n", eol), encoding="utf-8")


print("Applying CROWNBUILD patch 2...")

# 1) index.html
patch_file("index.html", [
    {
        "label": "Format Kingdom tooltip with <br>, hide Dragon Egg & remove Kingdom 40 hint",
        "done": "30: +1 Shop Slot\"",
        "old": r'''    <div class="pill" data-tip="Kingdom: Differently named structures you control. 10: +1 Shop Slot • 20: +10% Card Draw • 30: +1 Shop Slot &amp; Dragon Egg • 40: Kingdom Dragon.">Kingdom: <span id="u-kg" style="color:var(--gold)">0</span></div>''',
        "new": r'''    <div class="pill" data-tip="Kingdom: Differently named structures you control (+1 Building HP each).<br>10: +1 Shop Slot<br>20: +10% Card Draw<br>30: +1 Shop Slot">Kingdom: <span id="u-kg" style="color:var(--gold)">0</span></div>''',
    }
])

# 2) data.js
patch_file("data.js", [
    {
        "label": "Support critchance col + empowergems + empowerarrows on units",
        "done": "empowergems:",
        "old": r'''      critChance: numVal(r.critChance, 10), critDmg: numVal(r.critDmg, 50),''',
        "new": r'''      critChance: numVal(colVal(r, 'critchance', 'critChance', 'crit_chance'), 10),
      critDmg: numVal(colVal(r, 'critdmg', 'critDmg', 'crit_dmg'), 50),
      empowergems: (v => ['true', 'yes', 'y'].includes(String(v || '').trim().toLowerCase()) ? 20 : numVal(v, 0))(colVal(r, 'empowergems', 'empowerGems', 'empower_gems')),
      empowerarrows: (v => ['true', 'yes', 'y'].includes(String(v || '').trim().toLowerCase()) ? 20 : numVal(v, 0))(colVal(r, 'empowerarrows', 'empowerArrows', 'empower_arrows')),''',
    }
])

# 3) sim.js
patch_file("sim.js", [
    {
        "label": "Add unit empowergems & empowerarrows support to getCardBuffs",
        "done": "GEM_SPELLS",
        "old": r'''export function getCardBuffs(data, state, owner, cardId) {
  let dmg = 0, rad = 0;
  if (!state || !cardId) return { dmg, rad };
  const cid = cardId.toLowerCase();
  for (const b of state.buildings) {
    if (b.owner !== owner) continue;
    const sd = getStructDef(data, b.cardId);
    if (!sd?.buffCard) continue;
    const targets = String(sd.buffCard).toLowerCase().split(/[+|]/).map(s => s.trim()).filter(Boolean);
    if (targets.includes('*') || targets.includes(cid)) {
      dmg += sd.buffCardDmg || 0;
      rad += sd.buffCardRad || 0;
    }
  }
  return { dmg, rad };
}''',
        "new": r'''const GEM_SPELLS = new Set(['firegem', 'icegem', 'lightninggem', 'watergem']);
const ARROW_SPELLS = new Set(['hailofarrows', 'firearrows', 'elvenarrows']);

export function getCardBuffs(data, state, owner, cardId) {
  let dmg = 0, rad = 0;
  if (!state || !cardId) return { dmg, rad };
  const cid = cardId.toLowerCase();
  for (const b of state.buildings) {
    if (b.owner !== owner) continue;
    const sd = getStructDef(data, b.cardId);
    if (!sd?.buffCard) continue;
    const targets = String(sd.buffCard).toLowerCase().split(/[+|]/).map(s => s.trim()).filter(Boolean);
    if (targets.includes('*') || targets.includes(cid)) {
      dmg += sd.buffCardDmg || 0;
      rad += sd.buffCardRad || 0;
    }
  }
  const isGem = GEM_SPELLS.has(cid), isArrow = ARROW_SPELLS.has(cid);
  if (isGem || isArrow) {
    for (const u of state.units) {
      if (u.owner !== owner || u.hp <= 0) continue;
      const ud = unitDef(data, u);
      if (!ud) continue;
      if (isGem && ud.empowergems) {
        const v = ud.empowergems === true ? 20 : ud.empowergems;
        if (v > 0) { dmg += v; rad += v; }
      }
      if (isArrow && ud.empowerarrows) {
        const v = ud.empowerarrows === true ? 20 : ud.empowerarrows;
        if (v > 0) { dmg += v; rad += v; }
      }
    }
  }
  return { dmg, rad };
}''',
    },
    {
        "label": "Buildings gain HP equal to Kingdom score",
        "done": "b.kingdomHp",
        "old": r'''  state.kingdom = { 1: kSets[1].size, 2: kSets[2].size };
  state.kingdomRewards ||= { 1: {}, 2: {} };''',
        "new": r'''  state.kingdom = { 1: kSets[1].size, 2: kSets[2].size };
  for (const b of state.buildings) {
    if (b.owner !== 1 && b.owner !== 2) continue;
    const wantKgHp = state.kingdom[b.owner] || 0, prevKgHp = b.kingdomHp || 0;
    if (wantKgHp !== prevKgHp) {
      const diff = wantKgHp - prevKgHp;
      b.maxHp = Math.max(1, b.maxHp + diff);
      if (diff > 0) b.hp = Math.min(b.maxHp, b.hp + diff);
      else b.hp = Math.min(b.hp, b.maxHp);
      b.kingdomHp = wantKgHp;
    }
  }
  state.kingdomRewards ||= { 1: {}, 2: {} };''',
    },
])

# 4) game.js
patch_file("game.js", [
    {
        "label": "Render <br> in topbar data-tip tooltips",
        "done": "tip.innerHTML = pill.dataset.tip;",
        "old": r'''    tip.textContent = pill.dataset.tip;''',
        "new": r'''    tip.innerHTML = pill.dataset.tip;''',
    },
    {
        "label": "Hide Dragon Egg name in Kingdom 30 toast",
        "done": "'+1 Shop Slot unlocked!'",
        "old": r'''      30: ['Kingdom 30!', '+1 Shop Slot & Dragon Egg!'],''',
        "new": r'''      30: ['Kingdom 30!', '+1 Shop Slot unlocked!'],''',
    },
    {
        "label": "Show Empower Gems & Empower Arrows in unit hover tooltip",
        "done": "def.empowergems",
        "old": r'''    if (def.soulbound) tags.push('<span style="color:var(--cyn)">Soulbound</span>');''',
        "new": r'''    if (def.soulbound) tags.push('<span style="color:var(--cyn)">Soulbound</span>');
    if (def.empowergems > 0 || def.empowergems === true) tags.push(`<span style="color:var(--cyn)">Empower Gems +${def.empowergems === true ? 20 : Math.round(def.empowergems)}</span>`);
    if (def.empowerarrows > 0 || def.empowerarrows === true) tags.push(`<span style="color:var(--grn)">Empower Arrows +${def.empowerarrows === true ? 20 : Math.round(def.empowerarrows)}</span>`);''',
    },
    {
        "label": "Live-update hand/shop card buff labels when empower units spawn/die/upgrade",
        "done": "state._empSig",
        "old": r'''    document.getElementById('u-kg').textContent = `${state.kingdom?.[myId] || 0}${state.peaceful[myId] ? ' 🕊' : ''}`;''',
        "new": r'''    document.getElementById('u-kg').textContent = `${state.kingdom?.[myId] || 0}${state.peaceful[myId] ? ' 🕊' : ''}`;
    let empSig = 0;
    for (const u of state.units) if (u.owner === myId && u.hp > 0) {
      const ud = unitDef(data, u);
      if (ud) empSig += (ud.empowergems === true ? 20 : (ud.empowergems || 0)) + (ud.empowerarrows === true ? 20 : (ud.empowerarrows || 0)) * 1000;
    }
    if (state._empSig === undefined) state._empSig = empSig;
    else if (empSig !== state._empSig) { state._empSig = empSig; renderHUD(); }''',
    },
])

# 5) mods-builder.html (optional)
patch_file("mods-builder.html", [
    {
        "label": "Add empowergems and empowerarrows to builder",
        "done": "id:'empowergems'",
        "old": r'''  { id:'auraRad', cat:'Combat & Core', label:'Medic Aura Radius (auraRad)', kind:'num', def:'110', pct:false,
    desc:'Pixel radius for Medic Aura healing (default 110).' },''',
        "new": r'''  { id:'auraRad', cat:'Combat & Core', label:'Medic Aura Radius (auraRad)', kind:'num', def:'110', pct:false,
    desc:'Pixel radius for Medic Aura healing (default 110).' },
  { id:'empowergems', cat:'Combat & Core', label:'Empower Gems (empowergems)', kind:'num', def:'20', pct:false,
    desc:'Buffs firegem, icegem, lightninggem, and watergem (+N DMG and +N AoE) while this unit is alive.' },
  { id:'empowerarrows', cat:'Combat & Core', label:'Empower Arrows (empowerarrows)', kind:'num', def:'20', pct:false,
    desc:'Buffs hailofarrows, firearrows, and elvenarrows (+N DMG and +N AoE) while this unit is alive.' },''',
    }
], optional=True)

print("Done! Hard-refresh your browser (Ctrl+Shift+R) to load the changes.")