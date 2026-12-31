from pathlib import Path

ROOT = Path(__file__).resolve().parent


def patch_file(filename, patches):
    path = ROOT / filename
    if not path.exists():
        print(f"[MISS] {filename} (file not found)")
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


print("Applying Dragon Egg hatching + hand overflow patch...")

patch_file("sim.js", [
    {
        "label": "Add overflow option to giveCardToHand and hatchDragonEgg helper",
        "done": "function hatchDragonEgg",
        "old": r'''export function giveCardToHand(data, state, ui, owner, id) {
  if (!data.CARDS[id]) return;
  id = mintCard(data, id); // every new copy starts blank
  const ps = state.p[owner];
  if (ps.hand.length >= MAX_HAND) {
    ps.discardPile.push(id);
    if (owner === state.myId) addText(state, state.buildings.find(b => b.owner === state.myId)?.x || state.ww / 2, state.buildings.find(b => b.owner === state.myId)?.y || state.wh / 2, 'HAND 15 - BURNED!', '#fb7185');
    return;
  }
  addToHand(ps, id);
  if (owner === state.myId) ui.onHudDirty?.();
}''',
        "new": r'''export function giveCardToHand(data, state, ui, owner, id, overflow = false) {
  if (!data.CARDS[id]) return;
  id = mintCard(data, id); // every new copy starts blank
  const ps = state.p[owner];
  if (!overflow && ps.hand.length >= MAX_HAND) {
    ps.discardPile.push(id);
    if (owner === state.myId) addText(state, state.buildings.find(b => b.owner === state.myId)?.x || state.ww / 2, state.buildings.find(b => b.owner === state.myId)?.y || state.wh / 2, 'HAND 15 - BURNED!', '#fb7185');
    return;
  }
  addToHand(ps, id);
  if (owner === state.myId) ui.onHudDirty?.();
}

function hatchDragonEgg(data, state, ui, ow) {
  const isEgg = id => String(id || '').split('#')[0] === 'dragonegg';
  const ps = state.p[ow];
  const hCard = data.CARDS.hatchedegg;
  const hStruct = hCard?.kind === 'building' ? (hCard.structure || 'hatchedegg') : (data.STRUCTURES.hatchedegg ? 'hatchedegg' : null);
  const hUnit = hCard?.kind === 'unit' ? hCard.unit : (data.UNITS.hatchedegg ? 'hatchedegg' : null);
  let hudDirty = false, deckDirty = false;

  if (ps) {
    for (let i = ps.hand.length - 1; i >= 0; i--) {
      if (!isEgg(ps.hand[i])) continue;
      if (hCard) ps.hand[i] = mintCard(data, 'hatchedegg');
      else removeFromHand(ps, i);
      hudDirty = true;
    }
    for (const pile of [ps.drawPile, ps.discardPile]) {
      for (let i = pile.length - 1; i >= 0; i--) {
        if (!isEgg(pile[i])) continue;
        if (hCard) pile[i] = mintCard(data, 'hatchedegg');
        else pile.splice(i, 1);
        deckDirty = true;
      }
    }
  }

  for (let i = state.buildings.length - 1; i >= 0; i--) {
    const b = state.buildings[i];
    if (b.owner !== ow || (b.cardId !== 'dragonegg' && !isEgg(b.graveCard?.cardId))) continue;
    state.buildings.splice(i, 1);
    state.bldgVer = (state.bldgVer || 0) + 1;
    markFlowDirty(state, false);
    uncoverVeinsForBldg(state, b);
    addRing(state, b.x, b.y, 2.2, '#f5c451');
    spawnDust(state, b.x, b.y);
    sfxAt(state, 'levelup', b.x, b.y);
    if (hStruct) {
      const ok = placeBuilding(data, state, ow, hStruct, b.gx, b.gy, true, b.rot) || placeNear(data, state, ow, hStruct, b.gx, b.gy);
      if (ok && hCard && !hCard.exhaust) state.buildings[state.buildings.length - 1].graveCard = { owner: ow, cardId: 'hatchedegg' };
    } else if (hCard) {
      giveCardToHand(data, state, ui, ow, 'hatchedegg', true);
    }
  }

  for (let i = state.units.length - 1; i >= 0; i--) {
    const u = state.units[i];
    if (u.owner !== ow || (u.unitId !== 'dragonegg' && !isEgg(u.champ) && !isEgg(u.graveCard?.cardId))) continue;
    state.selectedUnits.delete(u.id);
    state.units.splice(i, 1);
    state.sh.dirty = true;
    addRing(state, u.x, u.y, 1.8, '#f5c451');
    sfxAt(state, 'levelup', u.x, u.y);
    if (hUnit && data.UNITS[hUnit]) {
      const nu = spawnUnit(data, state, ow, hUnit, u.x, u.y, { dmgMult:1, armor:0 }, null, false);
      if (nu && hCard && !hCard.exhaust) nu.graveCard = { owner: ow, cardId: 'hatchedegg' };
    } else if (hStruct) {
      const ok = placeNear(data, state, ow, hStruct, Math.floor(u.x / TILE), Math.floor(u.y / TILE));
      if (ok && hCard && !hCard.exhaust) state.buildings[state.buildings.length - 1].graveCard = { owner: ow, cardId: 'hatchedegg' };
    } else if (hCard) {
      giveCardToHand(data, state, ui, ow, 'hatchedegg', true);
    }
  }

  if (ow === state.myId) {
    if (hudDirty) ui.onHudDirty?.();
    if (deckDirty) ui.onDeckDirty?.();
  }
}''',
    },
    {
        "label": "Overflow hand on dragonegg/kingdomdragon and hatch dragonegg at Kingdom 40",
        "done": "hatchDragonEgg(data, state, ui, ow);",
        "old": r'''        giveCardToHand(data, state, ui, ow, 'dragonegg');
        if (data.CARDS.dragonegg) {
          if (ow === state.myId) ui.onDrawAnim?.('dragonegg');
          else if (state.pvpMode === 'host' && ow === 2) state.netEvents.push({ t:'draw', id:'dragonegg' });
        }
        notify(30);
      }
    }
    if (k >= 40 && !kr.r40) {
      kr.r40 = true;
      giveCardToHand(data, state, ui, ow, 'kingdomdragon');''',
        "new": r'''        giveCardToHand(data, state, ui, ow, 'dragonegg', true);
        if (data.CARDS.dragonegg) {
          if (ow === state.myId) ui.onDrawAnim?.('dragonegg');
          else if (state.pvpMode === 'host' && ow === 2) state.netEvents.push({ t:'draw', id:'dragonegg' });
        }
        notify(30);
      }
    }
    if (k >= 40 && !kr.r40) {
      kr.r40 = true;
      hatchDragonEgg(data, state, ui, ow);
      giveCardToHand(data, state, ui, ow, 'kingdomdragon', true);''',
    },
])

print("Done! Hard-refresh your browser (Ctrl+Shift+R) to load the changes.")