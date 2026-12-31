#!/usr/bin/env python3
"""Graveyard above the deck + click-to-view card galleries for deck and graveyard.

Put this next to game.js and pvp.js, then run:  python graveyard_and_gallery.py
Works on the original game.js or one already patched by fix_graveyard.py.
"""
import sys
from pathlib import Path

GY_STYLE = r"""gy.style.cssText = 'position:fixed;right:calc(16px + (var(--deck-w, 150px) - 98px) / 2 * var(--ui, 1));bottom:calc((var(--deck-h, 210px) * 0.74 + 62px) * var(--ui, 1));width:98px;height:98px;pointer-events:auto;cursor:pointer;transform:scale(var(--ui, 1));transform-origin:bottom right;display:flex;align-items:center;justify-content:center';"""

GY_HTML = r"""gy.innerHTML = `<img src="assets/graveyard.png" alt="Graveyard" style="width:100%;height:100%;display:block;object-fit:contain;image-rendering:auto;filter:drop-shadow(3px 3px 0 rgba(0,0,0,0.75))" onerror="this.style.display='none'"><span id="u-disc" style="position:absolute;left:50%;top:-38px;transform:translateX(-50%);background:rgba(9,14,26,0.94);border:2px solid var(--bd-hi);padding:2px 9px;color:var(--cyn);font:700 13px 'Quantico',monospace;white-space:nowrap;box-shadow:3px 3px 0 rgba(0,0,0,0.75)">0</span>`;"""

GALLERY = r"""// ---- deck / graveyard gallery ----
const pileModal = document.createElement('div');
pileModal.id = 'pile-modal';
pileModal.style.cssText = 'position:fixed;inset:0;background:rgba(6,10,14,0.84);display:none;align-items:center;justify-content:center;z-index:98';
pileModal.innerHTML = `<div class="mbox" style="width:calc(90vw / var(--ui, 1));max-width:900px"><h2 style="margin:0 0 10px"></h2><div style="display:flex;flex-wrap:wrap;gap:14px;justify-content:center;max-height:calc(68vh / var(--ui, 1));overflow-y:auto;padding:14px"></div><button type="button" style="margin-top:12px;cursor:pointer">Close</button></div>`;
document.body.appendChild(pileModal);
const closePile = () => { pileModal.style.display = 'none'; };
pileModal.querySelector('button').onclick = closePile;
pileModal.addEventListener('contextmenu', e => { e.preventDefault(); closePile(); });

function openPile(which) {
  if (!state) return;
  const ps = state.p[state.myId], guest = state.pvpMode === 'guest', isDeck = which === 'deck';
  const ids = isDeck ? (guest ? ps.viewDraw : ps.drawPile) : (guest ? ps.viewDisc : ps.discardPile);
  const cards = (ids || []).map(id => data.CARDS[id]).filter(Boolean);
  if (isDeck) cards.sort((a, b) => a.name.localeCompare(b.name)); // never reveals draw order
  else cards.reverse(); // newest discard first
  pileModal.querySelector('h2').textContent = `${isDeck ? 'Deck' : 'Graveyard'} (${cards.length})`;
  const grid = pileModal.querySelector('h2').nextElementSibling;
  grid.innerHTML = '';
  for (const c of cards) {
    const el = buildCardEl(c, false);
    el.style.cursor = 'default';
    grid.appendChild(el);
  }
  if (!cards.length) grid.textContent = 'No cards here yet.';
  pileModal.style.display = 'flex';
  grid.scrollTop = 0;
}
deckPile.style.pointerEvents = 'auto';
deckPile.style.cursor = 'pointer';
deckPile.addEventListener('click', () => openPile('deck'));
gy.addEventListener('click', () => openPile('graveyard'));
for (const el of [deckPile, gy]) el.addEventListener('contextmenu', e => { e.preventDefault(); closePile(); });
"""


def load(path):
    if not path.is_file():
        sys.exit(f"File not found: {path}. Nothing was changed.")
    raw = path.read_bytes()
    text = raw.decode("utf-8")
    nl = "\r\n" if "\r\n" in text else "\n"
    return raw, text.replace("\r\n", "\n"), nl


def swap(text, old, new):
    if text.count(old) != 1:
        sys.exit(f"Could not find the expected code: {old!r}. Nothing was changed.")
    return text.replace(old, new)


def set_line(text, prefix, new):
    lines = text.split("\n")
    hits = [i for i, l in enumerate(lines) if l.startswith(prefix)]
    if len(hits) != 1:
        sys.exit(f"Expected one line starting with {prefix!r}. Nothing was changed.")
    lines[hits[0]] = new
    return "\n".join(lines)


def main():
    here = Path(__file__).parent
    gp, pp = here / "game.js", here / "pvp.js"
    g_raw, g, g_nl = load(gp)
    p_raw, p, p_nl = load(pp)
    if "pile-modal" in g:
        print("Already patched. Nothing to do.")
        return

    g = set_line(g, "gy.style.cssText =", GY_STYLE)
    g = set_line(g, "gy.innerHTML =", GY_HTML)
    mark = "document.documentElement.style.setProperty('--deck-w', `${w}px`);"
    g = swap(g, mark, mark + "\n  document.documentElement.style.setProperty('--deck-h', `${h}px`);")
    anchor = "handRow.addEventListener('wheel',"
    g = swap(g, anchor, GALLERY + anchor)

    # PvP guest needs the card lists, not just the counts (deck is sent sorted)
    p = swap(p, "ds:p2.discardPile.length,",
             "ds:p2.discardPile.length, dl:[...p2.drawPile].sort(), xl:p2.discardPile,")
    p = swap(p, "p2.discCount = m.p2.ds;",
             "p2.discCount = m.p2.ds; p2.viewDraw = m.p2.dl; p2.viewDisc = m.p2.xl;")

    for path, raw, text, nl in ((gp, g_raw, g, g_nl), (pp, p_raw, p, p_nl)):
        path.with_name(path.name + ".gallery.bak").write_bytes(raw)
        path.write_bytes(text.replace("\n", nl).encode("utf-8"))
    print("Patched game.js and pvp.js (backups end in .gallery.bak)")


if __name__ == "__main__":
    main()
