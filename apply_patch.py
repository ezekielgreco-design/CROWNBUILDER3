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
        old_list = p["old"] if isinstance(p["old"], list) else [p["old"]]
        new = p["new"]

        if done in text:
            print(f"  [SKIP] {filename}: {label} (already applied)")
            continue

        matched = None
        for cand in old_list:
            if cand in text:
                matched = cand
                break

        if not matched:
            if not p.get("quiet_miss"):
                print(f"  [MISS] {filename}: {label} (pattern not found)")
            continue

        cnt = text.count(matched)
        if cnt != 1:
            print(f"  [WARN] {filename}: {label} (matched {cnt} times, skipped)")
            continue

        text = text.replace(matched, new, 1)
        changed = True
        print(f"  [OK]   {filename}: {label}")

    if changed:
        path.write_text(text.replace("\n", eol), encoding="utf-8")


print("Applying CROWNBUILD patch...")

# 1) index.html
patch_file("index.html", [
    {
        "label": "Replace Monuments pill with Kingdom pill",
        "done": 'id="u-kg"',
        "old": r'''    <div class="pill" data-tip="Neutral Map Monuments you are currently tapping.">Monuments: <span id="u-tw" style="color:var(--cyn)">0/12</span></div>''',
        "new": r'''    <div class="pill" data-tip="Kingdom: Differently named structures you control. 10: +1 Shop Slot • 20: +10% Card Draw • 30: +1 Shop Slot &amp; Dragon Egg • 40: Kingdom Dragon.">Kingdom: <span id="u-kg" style="color:var(--gold)">0</span></div>''',
    }
])

# 2) data.js
patch_file("data.js", [
    {
        "label": "Add oh, thorns, knockback, critChance, critDmg, auraHeal, auraRad, soulbound to UNITS",
        "done": "critChance: numVal",
        "old": r'''      lifelink: Math.max(0, numVal(parseFloat(colVal(r, 'lifelink', 'Lifelink')), 0)), spd: numVal(r.spd, 55), range: numVal(r.range, 24), cd: Math.max(0.1, numVal(r.cd, 1.0)),''',
        "new": r'''      lifelink: Math.max(0, numVal(parseFloat(colVal(r, 'lifelink', 'Lifelink')), 0)),
      oh: numVal(r.oh, 0), thorns: numVal(r.thorns, 0), knockback: numVal(r.knockback, 0),
      critChance: numVal(r.critChance, 10), critDmg: numVal(r.critDmg, 50),
      auraHeal: numVal(r.auraHeal, 0), auraRad: numVal(r.auraRad, 110),
      soulbound: boolVal(r.soulbound),
      spd: numVal(r.spd, 55), range: numVal(r.range, 24), cd: Math.max(0.1, numVal(r.cd, 1.0)),''',
    }
])

# 3) upgrades.js
patch_file("upgrades.js", [
    {
        "label": "Apply bonus shield (oh) in apply()",
        "done": "const oh = Math.round",
        "old": r'''function apply(data, u, id) {
  const was = unitDef(data, u);
  (u.ups ||= []).push(id); delete u._def;
  const now = unitDef(data, u), hp = Math.round(now.hp - was.hp), mult = u.totemHpMult || 1;
  if (hp) { u.baseMaxHp = (u.baseMaxHp || u.maxHp / mult) + hp; u.maxHp += Math.round(hp * mult); u.hp += Math.round(hp * mult); }
  u.dmg += Math.round(now.dmg - was.dmg);
  u.armor += now.armor - was.armor;
}''',
        "new": r'''function apply(data, u, id) {
  const was = unitDef(data, u);
  (u.ups ||= []).push(id); delete u._def;
  const now = unitDef(data, u), hp = Math.round(now.hp - was.hp), mult = u.totemHpMult || 1;
  if (hp) { u.baseMaxHp = (u.baseMaxHp || u.maxHp / mult) + hp; u.maxHp += Math.round(hp * mult); u.hp += Math.round(hp * mult); }
  const oh = Math.round((now.oh || 0) - (was.oh || 0));
  if (oh) u.oh = Math.max(0, (u.oh || 0) + oh);
  u.dmg += Math.round(now.dmg - was.dmg);
  u.armor += now.armor - was.armor;
}''',
    }
])

# 4) sim.js
patch_file("sim.js", [
    {
        "label": "Crit styling in addDmgNum",
        "done": "netEv = true, crit = false",
        "old": r'''export function addDmgNum(state, t, dmg, isB, netEv = true) {
  const v = Math.round(dmg);
  if (v <= 0 || state.effects.length > 150) return;
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 24) {
    state.netEvents.push({ t:'dmg', x:Math.round(t.x), y:Math.round(t.y), v, isB, own:t.owner || 0 });
  }
  const scary = t.owner === state.myId;
  state.effects.push({
    type:'dmg', x: t.x + (Math.random() - 0.5) * 14, y: t.y + (Math.random() - 0.5) * 10, z: isB ? 22 : 10,
    vx: (Math.random() - 0.5) * 12, text: scary ? `-${v}` : `${v}`, color: scary ? '#FF6E7F' : '#ffffff',
    scary, big: v >= 24, t: 0, dur: 0.65
  });
}''',
        "new": r'''export function addDmgNum(state, t, dmg, isB, netEv = true, crit = false) {
  const v = Math.round(dmg);
  if (v <= 0 || state.effects.length > 150) return;
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 24) {
    state.netEvents.push({ t:'dmg', x:Math.round(t.x), y:Math.round(t.y), v, isB, own:t.owner || 0, cr:crit ? 1 : 0 });
  }
  const scary = t.owner === state.myId;
  state.effects.push({
    type:'dmg', x: t.x + (Math.random() - 0.5) * 14, y: t.y + (Math.random() - 0.5) * 10, z: isB ? 22 : 10,
    vx: (Math.random() - 0.5) * 12, text: scary ? `-${v}` : `${v}`, color: scary ? (crit ? '#fb923c' : '#FF6E7F') : (crit ? '#fde047' : '#ffffff'),
    scary, big: crit || v >= 24, t: 0, dur: 0.65
  });
}''',
    },
    {
        "label": "Default 3 shop slots in makePlayerState",
        "done": "jit: [rollJit(), rollJit(), rollJit()],",
        "old": r'''  return {
    drawPile: deck, discardPile: [], hand: [], drawTimer: 0, rerollTier: 0, jit: [rollJit(), rollJit(), rollJit(), rollJit()],
    shop: [rollShop(data, null), rollShop(data, null), rollShop(data, null), rollShop(data, null)].filter(Boolean),
    drawCount: deck.length, discCount: 0, pendingChest: null
  };''',
        "new": r'''  return {
    drawPile: deck, discardPile: [], hand: [], drawTimer: 0, rerollTier: 0, jit: [rollJit(), rollJit(), rollJit()],
    shop: [rollShop(data, null), rollShop(data, null), rollShop(data, null)].filter(Boolean),
    drawCount: deck.length, discCount: 0, pendingChest: null
  };''',
    },
    {
        "label": "Default 3 shop slots in rerollShopCards",
        "done": "Math.max(3, ps.shop.length)",
        "old": r'''  const count = state.bonuses?.[owner]?.shopSlots || Math.max(4, ps.shop.length);''',
        "new": r'''  const count = state.bonuses?.[owner]?.shopSlots || Math.max(3, ps.shop.length);''',
    },
    {
        "label": "Kingdom state & 3 default shop slots in initMatch",
        "done": "kingdomRewards:",
        "old": r'''    towerBonus: { 1: 0, 2: 0 }, peaceful: { 1: false, 2: false }, drawMult: { 1: 1, 2: 1 },
    goblinTimer: { 1: 0, 2: 0 }, skelTimer: { 1: 0, 2: 0 }, skelKills: { 1: 0, 2: 0 }, views: {},
    bonuses: {
      1:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0, shopSlots:4, chickenMult:1 },
      2:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0, shopSlots:4, chickenMult:1 }
    },''',
        "new": r'''    towerBonus: { 1: 0, 2: 0 }, kingdom: { 1: 0, 2: 0 }, kingdomRewards: { 1: {}, 2: {} }, peaceful: { 1: false, 2: false }, drawMult: { 1: 1, 2: 1 },
    goblinTimer: { 1: 0, 2: 0 }, skelTimer: { 1: 0, 2: 0 }, skelKills: { 1: 0, 2: 0 }, views: {},
    bonuses: {
      1:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0, shopSlots:3, chickenMult:1 },
      2:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0, shopSlots:3, chickenMult:1 }
    },''',
    },
    {
        "label": "Include base def.oh in spawnUnit",
        "done": "(def.oh || 0)",
        "old": [
            r'''  let oh = activeWorker ? 0 : bns.overheal;''',
            r'''  let oh = def.worker ? 0 : bns.overheal;''',
        ],
        "new": r'''  let oh = (def.oh || 0) + (activeWorker ? 0 : bns.overheal);''',
    },
    {
        "label": "Crits for all units in applyDmg",
        "done": "const aDefCrit =",
        "old": r'''  const hpBefore = Math.max(0, t.hp) + Math.max(0, t.oh || 0);
  dealRaw(t, d); addDmgNum(state, t, d, isB);''',
        "new": r'''  const aDefCrit = attUnit && unitDef(data, attUnit);
  let crit = false;
  if (aDefCrit && Math.random() * 100 < (aDefCrit.critChance ?? 10)) {
    crit = true;
    d *= 1 + (aDefCrit.critDmg ?? 50) / 100;
  }
  const hpBefore = Math.max(0, t.hp) + Math.max(0, t.oh || 0);
  dealRaw(t, d); addDmgNum(state, t, d, isB, true, crit);''',
    },
    {
        "label": "Knockback in applyDmg",
        "done": "aDefCrit?.knockback",
        "old": r'''    if (attUnit) applyFreeze(t, unitDef(data, attUnit)?.freeze);
  }''',
        "new": r'''    if (attUnit) applyFreeze(t, unitDef(data, attUnit)?.freeze);
    if (attUnit && t.hp > 0 && (aDefCrit?.knockback || 0) > 0) {
      const kx = t.x - attUnit.x, ky = t.y - attUnit.y, kd = Math.hypot(kx, ky) || 1;
      const px = t.x, py = t.y, km = t.isBoss ? 0.35 : (tDef?.titan ? 0.5 : 1);
      t.x = Math.max(TILE, Math.min(state.ww - TILE, t.x + (kx / kd) * aDefCrit.knockback * km));
      t.y = Math.max(TILE, Math.min(state.wh - TILE, t.y + (ky / kd) * aDefCrit.knockback * km));
      clampGroundUnit(state, t, tDef || { r:9 }, px, py, unitRadius(data, t), (tDef?.titan || t.isBoss) ? 3 : 1);
    }
  }''',
    },
    {
        "label": "Unit thorns in applyDmg",
        "done": "tDef?.thorns",
        "old": r'''    const refl = d * state.bonuses[t.owner].thorns;
    dealRaw(attUnit, refl); addDmgNum(state, attUnit, refl, false);
  }''',
        "new": r'''    const refl = d * state.bonuses[t.owner].thorns;
    dealRaw(attUnit, refl); addDmgNum(state, attUnit, refl, false);
  } else if (!isB && attUnit && (tDef?.thorns || 0) > 0 && (aDefCrit?.range || 0) <= 40) {
    const refl = d * (tDef.thorns / 100);
    dealRaw(attUnit, refl); addDmgNum(state, attUnit, refl, false);
  }''',
    },
    {
        "label": "Kingdom counting, 10/20/30/40 rewards & 3 default shop slots in stepSimulation",
        "done": "state.kingdomRewards ||=",
        "old": r'''  const tc = { 1:0, 2:0 };
  const bns = {
    1:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0, shopSlots:4, chickenMult:1 },
    2:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0, shopSlots:4, chickenMult:1 }
  };
  for (const mt of state.mapTowers) {
    mt.p1 = false; mt.p2 = false;
    for (const b of state.buildings) if (rectsNear(mt, b, mt.rad)) { if (b.owner === 1) mt.p1 = true; else if (b.owner === 2) mt.p2 = true; }
    for (const ow of [1, 2]) if ((ow === 1 && mt.p1) || (ow === 2 && mt.p2)) {
      tc[ow]++; const o = bns[ow];
      if (mt.bonus === 'dmg') o.dmg += 0.05; else if (mt.bonus === 'gold') o.gold += 0.10;
      else if (mt.bonus === 'regen') o.regen += 3; else if (mt.bonus === 'draw') o.drawSpd += 0.05;
      else if (mt.bonus === 'overheal') o.overheal += 15; else if (mt.bonus === 'thorns') o.thorns += 0.20;
      else if (mt.bonus === 'shop') o.shopSlots++;
      else if (mt.bonus === 'chicken') o.chickenMult += 9;
    }
  }
  state.towerBonus = tc; state.bonuses = bns;''',
        "new": r'''  const tc = { 1:0, 2:0 }, kSets = { 1: new Set(), 2: new Set() };
  for (const b of state.buildings) {
    if (b.owner === 1 || b.owner === 2) kSets[b.owner].add(getStructDef(data, b.cardId)?.name || b.cardId);
  }
  state.kingdom = { 1: kSets[1].size, 2: kSets[2].size };
  state.kingdomRewards ||= { 1: {}, 2: {} };
  const bns = {
    1:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0, shopSlots:3, chickenMult:1 },
    2:{ dmg:1, gold:1, siege:1, spawn:1, move:1, armor:0, hpMult:1, atkSpd:1, range:1, regen:0, drawSpd:1, overheal:0, bounty:1, thorns:0, shopSlots:3, chickenMult:1 }
  };
  for (const ow of [1, 2]) {
    const k = state.kingdom[ow], kr = (state.kingdomRewards[ow] ||= {}), o = bns[ow];
    const notify = (m) => {
      if (ow === state.myId) ui.onKingdom?.(m);
      else if (state.pvpMode === 'host' && ow === 2) state.netEvents.push({ t:'kg', m });
    };
    if (k >= 10) { o.shopSlots++; if (!kr.r10) { kr.r10 = true; notify(10); } }
    if (k >= 20) { o.drawSpd += 0.10; if (!kr.r20) { kr.r20 = true; notify(20); } }
    if (k >= 30) {
      o.shopSlots++;
      if (!kr.r30) {
        kr.r30 = true;
        giveCardToHand(data, state, ui, ow, 'dragonegg');
        if (data.CARDS.dragonegg) {
          if (ow === state.myId) ui.onDrawAnim?.('dragonegg');
          else if (state.pvpMode === 'host' && ow === 2) state.netEvents.push({ t:'draw', id:'dragonegg' });
        }
        notify(30);
      }
    }
    if (k >= 40 && !kr.r40) {
      kr.r40 = true;
      giveCardToHand(data, state, ui, ow, 'kingdomdragon');
      if (data.CARDS.kingdomdragon) {
        if (ow === state.myId) ui.onDrawAnim?.('kingdomdragon');
        else if (state.pvpMode === 'host' && ow === 2) state.netEvents.push({ t:'draw', id:'kingdomdragon' });
      }
      notify(40);
    }
  }
  for (const mt of state.mapTowers) {
    mt.p1 = false; mt.p2 = false;
    for (const b of state.buildings) if (rectsNear(mt, b, mt.rad)) { if (b.owner === 1) mt.p1 = true; else if (b.owner === 2) mt.p2 = true; }
    for (const ow of [1, 2]) if ((ow === 1 && mt.p1) || (ow === 2 && mt.p2)) {
      tc[ow]++; const o = bns[ow];
      if (mt.bonus === 'dmg') o.dmg += 0.05; else if (mt.bonus === 'gold') o.gold += 0.10;
      else if (mt.bonus === 'regen') o.regen += 3; else if (mt.bonus === 'draw') o.drawSpd += 0.05;
      else if (mt.bonus === 'overheal') o.overheal += 15; else if (mt.bonus === 'thorns') o.thorns += 0.20;
      else if (mt.bonus === 'shop') o.shopSlots++;
      else if (mt.bonus === 'chicken') o.chickenMult += 9;
    }
  }
  state.towerBonus = tc; state.bonuses = bns;''',
    },
    {
        "label": "Medic Aura (auraHeal / auraRad) in unit loop",
        "done": "def.auraHeal",
        "old": r'''    let bsBusy = false;''',
        "new": r'''    if ((def.auraHeal || 0) > 0 && (u._auraT = (u._auraT || 0) + dt) >= 1) {
      u._auraT -= 1;
      const rad = def.auraRad || 110, hv = def.auraHeal;
      let healedAny = false;
      forEachUnitInRadius(state, u.x, u.y, rad, a => {
        if (a.owner === u.owner && a.hp > 0 && a.hp < a.maxHp) {
          const before = a.hp;
          a.hp = Math.min(a.maxHp, a.hp + hv);
          if (a.hp - before >= 1) { addHealNum(state, a, a.hp - before, false); healedAny = true; }
        }
      });
      if (healedAny) { addRing(state, u.x, u.y, rad / TILE, 'rgba(74,222,128,0.45)'); sfxAt(state, 'heal', u.x, u.y); }
    }

    let bsBusy = false;''',
    },
    {
        "label": "Soulbound return-to-hand on death",
        "done": "unitDef(data, u)?.soulbound",
        "old": r'''      if (u.graveCard) {
        const gc = u.graveCard, gps = state.p[gc.owner];
        if (gps && data.CARDS[gc.cardId]) {
          gps.discardPile.push(gc.cardId);
          if (gc.owner === state.myId) deckDirty = true;
        }
      }''',
        "new": r'''      if (u.graveCard) {
        const gc = u.graveCard, gps = state.p[gc.owner];
        if (gps && data.CARDS[gc.cardId]) {
          if (unitDef(data, u)?.soulbound && gps.hand.length < MAX_HAND) {
            addToHand(gps, gc.cardId);
            addRing(state, u.x, u.y, 1.4, '#67e8f9');
            addText(state, u.x, u.y, 'SOULBOUND!', '#67e8f9');
            if (gc.owner === state.myId) ui.onHudDirty?.();
          } else {
            gps.discardPile.push(gc.cardId);
          }
          if (gc.owner === state.myId) deckDirty = true;
        }
      }''',
    },
])

# 5) game.js
patch_file("game.js", [
    {
        "label": "Fix rerollShop ps typo (if present)",
        "done": "const rCost = getRerollCost(state.p[state.myId]);",
        "old": r'''function rerollShop() {
  if (!state) return;
  const rCost = getRerollCost(ps);''',
        "new": r'''function rerollShop() {
  if (!state) return;
  const rCost = getRerollCost(state.p[state.myId]);''',
        "quiet_miss": True,
    },
    {
        "label": "Add onKingdom toast handler",
        "done": "onKingdom:",
        "old": r'''  onChestOpen: (choices) => openChestModal(choices),''',
        "new": r'''  onKingdom: (m) => {
    const msgs = {
      10: ['Kingdom 10!', '+1 Shop Slot unlocked'],
      20: ['Kingdom 20!', '+10% Faster Card Draw'],
      30: ['Kingdom 30!', '+1 Shop Slot & Dragon Egg!'],
      40: ['Kingdom 40!', 'Kingdom Dragon Unlocked!']
    };
    const pair = msgs[m];
    if (pair) { showToast(pair[0], '#f5c451', '#fef08a', pair[1], 4200); sfxUI('chest'); }
  },
  onChestOpen: (choices) => openChestModal(choices),''',
    },
    {
        "label": "Show Thorns, Knockback, Crit, Medic Aura & Soulbound in unit tooltip",
        "done": "def.soulbound",
        "old": r'''    if (def.ap) tags.push('Armor Piercing'); if (def.splash > 0) tags.push(`Cleave ${Math.round(dmg * (def.splashDmg == null ? 1 : def.splashDmg / (def.dmg || 15)))}`);''',
        "new": r'''    if (def.ap) tags.push('Armor Piercing'); if (def.splash > 0) tags.push(`Cleave ${Math.round(dmg * (def.splashDmg == null ? 1 : def.splashDmg / (def.dmg || 15)))}`);
    if ((def.thorns || 0) > 0) tags.push(`Thorns ${Math.round(def.thorns)}%`);
    if ((def.knockback || 0) > 0) tags.push(`Knockback ${Math.round(def.knockback)}`);
    if ((def.critChance ?? 10) > 0) tags.push(`<span style="color:var(--gold)">Crit ${Math.round(def.critChance ?? 10)}% (+${Math.round(def.critDmg ?? 50)}%)</span>`);
    if ((def.auraHeal || 0) > 0) tags.push(`<span style="color:var(--grn)">Medic +${Math.round(def.auraHeal)}/s</span>`);
    if (def.soulbound) tags.push('<span style="color:var(--cyn)">Soulbound</span>');''',
    },
    {
        "label": "Update Kingdom pill instead of Monuments pill",
        "done": "getElementById('u-kg')",
        "old": r'''    document.getElementById('u-tw').textContent = `${state.towerBonus[myId]}/${state.mapTowers.length}${state.peaceful[myId] ? ' 🕊' : ''}`;''',
        "new": r'''    document.getElementById('u-kg').textContent = `${state.kingdom?.[myId] || 0}${state.peaceful[myId] ? ' 🕊' : ''}`;''',
    },
])

# 6) pvp.js
patch_file("pvp.js", [
    {
        "label": "Send kingdom count in host snapshot",
        "done": "kg: state.kingdom",
        "old": r'''    st: state.stone[me], sti: state.stoneInc[me], lb: state.lumber[me], lbi: state.lumberInc[me], fd: state.food[me], fdi: state.foodInc[me], gm: state.gem[me], gmi: state.gemInc[me], fa: state.faith[me], fai: state.faithInc[me], sl: state.steel[me], sli: state.steelInc[me], gu: p2.gemsUsed || 0, tb: state.towerBonus[me],''',
        "new": r'''    st: state.stone[me], sti: state.stoneInc[me], lb: state.lumber[me], lbi: state.lumberInc[me], fd: state.food[me], fdi: state.foodInc[me], gm: state.gem[me], gmi: state.gemInc[me], fa: state.faith[me], fai: state.faithInc[me], sl: state.steel[me], sli: state.steelInc[me], gu: p2.gemsUsed || 0, tb: state.towerBonus[me], kg: state.kingdom?.[me] || 0,''',
    },
    {
        "label": "Apply kingdom count on guest snapshot",
        "done": "state.kingdom ||=",
        "old": r'''  state.towerBonus[me] = m.tb;''',
        "new": r'''  state.towerBonus[me] = m.tb; (state.kingdom ||= { 1: 0, 2: 0 })[me] = m.kg || 0;''',
    },
    {
        "label": "Sync crit dmg numbers & kingdom milestone toast to guest",
        "done": "!!ev.cr",
        "old": r'''    else if (ev.t === 'dmg') addDmgNum(state, { x:ev.x, y:ev.y, owner:ev.own }, ev.v, ev.isB, false);''',
        "new": r'''    else if (ev.t === 'dmg') addDmgNum(state, { x:ev.x, y:ev.y, owner:ev.own }, ev.v, ev.isB, false, !!ev.cr);
    else if (ev.t === 'kg') ui.onKingdom?.(ev.m);''',
    },
])

# 7) mods-builder.html (optional)
patch_file("mods-builder.html", [
    {
        "label": "Add oh, thorns, knockback, critChance, critDmg, auraHeal, auraRad",
        "done": "id:'knockback'",
        "old": r'''  { id:'r', cat:'Combat & Core', label:'Hitbox Radius (r)', kind:'num', def:'3', pct:false,
    desc:'Collision/hitbox radius in pixels (ground clamping caps effective wall radius at 9).' },''',
        "new": r'''  { id:'r', cat:'Combat & Core', label:'Hitbox Radius (r)', kind:'num', def:'3', pct:false,
    desc:'Collision/hitbox radius in pixels (ground clamping caps effective wall radius at 9).' },
  { id:'oh', cat:'Combat & Core', label:'Bonus Shield (oh)', kind:'num', def:'30', pct:false,
    desc:'Grants bonus Shield (SHD) on spawn and immediately to living copies when picked.' },
  { id:'thorns', cat:'Combat & Core', label:'Thorns % (thorns)', kind:'num', def:'25', pct:false,
    desc:'Reflects this percentage of incoming melee damage back at the attacker.' },
  { id:'knockback', cat:'Combat & Core', label:'Knockback (knockback)', kind:'num', def:'18', pct:false,
    desc:'Pushes hit enemy units back by this many pixels (clamped at cliffs/walls; reduced for Titans/Bosses).' },
  { id:'critChance', cat:'Combat & Core', label:'Crit Chance % (critChance)', kind:'num', def:'15', pct:false,
    desc:'Adds % chance to critically strike (all units start at 10% base crit chance).' },
  { id:'critDmg', cat:'Combat & Core', label:'Crit Bonus Damage % (critDmg)', kind:'num', def:'50', pct:false,
    desc:'Adds extra % damage on crits (all units start at +50% crit damage).' },
  { id:'auraHeal', cat:'Combat & Core', label:'Medic Aura Heal/s (auraHeal)', kind:'num', def:'8', pct:false,
    desc:'Heals nearby friendly units every second inside auraRad.' },
  { id:'auraRad', cat:'Combat & Core', label:'Medic Aura Radius (auraRad)', kind:'num', def:'110', pct:false,
    desc:'Pixel radius for Medic Aura healing (default 110).' },''',
    }
], optional=True)

print("Done! Hard-refresh your browser (Ctrl+Shift+R) to load the changes.")