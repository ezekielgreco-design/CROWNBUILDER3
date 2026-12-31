from pathlib import Path

path = Path("game.js")
raw = path.read_bytes()
nl = "\r\n" if b"\r\n" in raw else "\n"
text = raw.decode("utf-8").replace("\r\n", "\n")

patches = [
    (
        r"""  const gy = document.createElement('div');
  gy.title = 'Discard Pile (Graveyard)';
  gy.style.cssText = 'position:relative;width:28px;height:28px;flex-shrink:0;display:flex;align-items:center;justify-content:center';
  gy.innerHTML = `<img src="assets/graveyard.png" alt="Graveyard" style="width:100%;height:100%;display:block;object-fit:contain;image-rendering:pixelated" onerror="this.style.display='none'"><span id="u-disc" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#eef6f2;font:700 12px 'Quantico',monospace;text-shadow:-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000,1px 1px 0 #000,0 1px 3px #000">0</span>`;
  chargeRow.appendChild(gy);
}""",
        r"""  if (oldDisc) oldDisc.setAttribute('data-old-disc', '1');
}""",
    ),
    (
        r"""deckPile.style.zIndex = String(Math.max(1, (Number.isFinite(hudZ) && hudZ > 5 ? hudZ : 15) - 1));""",
        r"""deckPile.style.zIndex = String(Math.max(1, (Number.isFinite(hudZ) && hudZ > 5 ? hudZ : 15) - 1));

const gy = document.createElement('div');
gy.id = 'graveyard-pile';
gy.title = 'Discard Pile (Graveyard)';
gy.style.cssText = 'position:fixed;right:calc(16px + (var(--deck-w, 150px) + 12px) * var(--ui, 1));bottom:4px;width:196px;height:196px;pointer-events:none;transform:scale(var(--ui, 1));transform-origin:bottom right;display:flex;align-items:center;justify-content:center';
gy.innerHTML = `<img src="assets/graveyard.png" alt="Graveyard" style="width:100%;height:100%;display:block;object-fit:contain;image-rendering:pixelated;filter:drop-shadow(3px 3px 0 rgba(0,0,0,0.75))" onerror="this.style.display='none'"><span id="u-disc" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#eef6f2;font:700 28px 'Quantico',monospace;text-shadow:-2px -2px 0 #000,2px -2px 0 #000,-2px 2px 0 #000,2px 2px 0 #000,0 2px 6px #000">0</span>`;
document.body.appendChild(gy);
gy.style.zIndex = deckPile.style.zIndex;""",
    ),
    (
        r"""  deckPile.style.width = `${w}px`;
  deckPile.style.height = `${h}px`;""",
        r"""  deckPile.style.width = `${w}px`;
  deckPile.style.height = `${h}px`;
  document.documentElement.style.setProperty('--deck-w', `${w}px`);""",
    ),
]

changed = False
for idx, (old, new) in enumerate(patches, 1):
    if new in text:
        continue
    if old not in text:
        raise SystemExit(f"Could not find target block #{idx} in game.js.")
    text = text.replace(old, new, 1)
    changed = True

if changed:
    path.write_bytes(text.replace("\n", nl).encode("utf-8"))
    print("Patched game.js: moved graveyard icon next to the deck at 7x size (196x196).")
else:
    print("game.js is already patched.")