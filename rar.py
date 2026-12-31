from pathlib import Path

path = Path("game.js")
raw = path.read_bytes()
nl = "\r\n" if b"\r\n" in raw else "\n"
text = raw.decode("utf-8").replace("\r\n", "\n")

patches = [
    (
        r"""const TUT_STEPS = [
  { text:'Drag a card from your hand to play it.', icon:'assets/handtut.png' },
  { text:'Right click drag or WASD to pan the screen', icon:'assets/pantut.png' },
  { text:'Use scroll wheel or Q and E to zoom', icon:'assets/zoomtut.png' },
  { text:'Open the shop with the shop button above your hand to buy cards for your deck', icon:'assets/shoptut.png' },
  { text:'Hover the resources at the top left to see what each one does.', icon:'assets/resourcetut.png' }
];""",
        r"""const TUT_STEPS = [
  { text:'Drag a card from your hand to play it.', icon:'assets/handtut.png' },
  { text:'Right click drag or WASD to pan the screen', icon:'assets/pantut.png' },
  { text:'Use scroll wheel or Q and E to zoom', icon:'assets/zoomtut.png' },
  { text:'Open the shop with the shop button above your hand to buy cards for your deck', icon:'assets/shoptut.png' },
  { text:'Hover the resources at the top left of your screen to see what each one does.', icon:'assets/resourcetut.png' },
  { text:"The blue bar above your hand will draw you a card each time it fills up. You have a soft hand size limit of 9 so don't let them sit in your hand too long! Click to dismiss this message.", icon:'assets/drawtut.png' }
];""",
    ),
    (
        r"""tutBox.innerHTML = '<img id="tut-img" alt="" style="width:102px;height:102px;object-fit:contain;image-rendering:pixelated;flex-shrink:0" onerror="this.style.display=\'none\'"><div id="tut-txt"></div><div style="position:absolute;left:0;right:0;bottom:0;height:3px;background:#090E1A"><div id="tut-bar" style="height:100%;width:0%;background:#38bdf8;transition:width 0.12s"></div></div>';
document.body.appendChild(tutBox);""",
        r"""tutBox.innerHTML = '<img id="tut-img" alt="" style="width:102px;height:102px;object-fit:contain;image-rendering:pixelated;flex-shrink:0" onerror="this.style.display=\'none\'"><div id="tut-txt"></div><div style="position:absolute;left:0;right:0;bottom:0;height:3px;background:#090E1A"><div id="tut-bar" style="height:100%;width:0%;background:#38bdf8;transition:width 0.12s"></div></div>';
document.body.appendChild(tutBox);
tutBox.onclick = () => { if (tutStep === 5) completeTutStep(5); };""",
    ),
    (
        r"""    tutBox.style.display = 'flex';
    tutBox.animate?.([{ transform:'translateX(14px)', opacity:0 }, { transform:'translateX(0)', opacity:1 }], { duration:180, easing:'ease-out' });""",
        r"""    tutBox.style.cursor = tutStep === 5 ? 'pointer' : 'default';
    tutBox.style.display = 'flex';
    tutBox.animate?.([{ transform:'translateX(14px)', opacity:0 }, { transform:'translateX(0)', opacity:1 }], { duration:180, easing:'ease-out' });""",
    ),
    (
        r"""const handRow = document.getElementById('hand-row');""",
        r"""const hudSideEl = document.getElementById('hud-side');
const barWrapEl = document.getElementById('draw-bar-wrap');
const barEl = document.getElementById('draw-bar');
const shopBtnEl = document.getElementById('b-shop');
if (hudSideEl && barWrapEl) {
  const oldHc = document.getElementById('u-hc'), oldDeck = document.getElementById('u-deck'), oldDisc = document.getElementById('u-disc');
  const hideTag = (ref) => {
    let node = ref;
    while (node && node.parentElement && !node.parentElement.contains(barWrapEl) && (!shopBtnEl || !node.parentElement.contains(shopBtnEl))) {
      node = node.parentElement;
    }
    if (node && node !== barWrapEl && !node.contains(barWrapEl) && (!shopBtnEl || (node !== shopBtnEl && !node.contains(shopBtnEl)))) {
      node.style.display = 'none';
    }
  };
  hideTag(oldHc); hideTag(oldDeck); hideTag(oldDisc);
  for (const ch of [...barWrapEl.parentElement.childNodes]) {
    if (ch.nodeType === 3 && ch.textContent.trim()) ch.textContent = '';
  }
  if (oldDisc) oldDisc.removeAttribute('id');

  const chargeRow = document.createElement('div');
  chargeRow.style.cssText = 'display:flex;align-items:center;gap:8px;width:100%';
  barWrapEl.parentElement.insertBefore(chargeRow, barWrapEl);
  chargeRow.appendChild(barWrapEl);
  barWrapEl.style.flex = '1';
  barWrapEl.style.height = '16px';
  barWrapEl.style.minHeight = '16px';
  if (barEl) barEl.style.height = '100%';

  const gy = document.createElement('div');
  gy.title = 'Discard Pile (Graveyard)';
  gy.style.cssText = 'position:relative;width:28px;height:28px;flex-shrink:0;display:flex;align-items:center;justify-content:center';
  gy.innerHTML = `<img src="assets/graveyard.png" alt="Graveyard" style="width:100%;height:100%;display:block;object-fit:contain;image-rendering:pixelated" onerror="this.style.display='none'"><span id="u-disc" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#eef6f2;font:700 12px 'Quantico',monospace;text-shadow:-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000,1px 1px 0 #000,0 1px 3px #000">0</span>`;
  chargeRow.appendChild(gy);
}

const handRow = document.getElementById('hand-row');""",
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
    print("Patched game.js: removed Hand/Deck text, added taller bar + graveyard icon, and added final click-to-dismiss draw tutorial step.")
else:
    print("game.js is already patched.")