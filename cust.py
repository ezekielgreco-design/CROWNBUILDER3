from pathlib import Path

path = Path("game.js")
raw = path.read_bytes()
nl = "\r\n" if b"\r\n" in raw else "\n"
text = raw.decode("utf-8").replace("\r\n", "\n")

patches = [
    (
        r"""const REF_W = 1625, REF_H = 1166;
let uiScale = 1;""",
        r"""const REF_W = 1625, REF_H = 1166;
let uiScale = 1, baseScale = 1, uiMult = 1;
try { const v = Number(localStorage.getItem('ui-scale')); if (v >= 0.6 && v <= 1.4) uiMult = v; } catch {}""",
    ),
    (
        r"""  const prevScale = uiScale;
  uiScale = Math.max(0.45, Math.min(viewW / REF_W, viewH / REF_H));
  document.documentElement.style.setProperty('--ui', uiScale.toFixed(4));
  if (prevScale && uiScale !== prevScale) {
    cam.zoom = Math.max(1.3 * uiScale, Math.min(3.8 * uiScale, cam.zoom * (uiScale / prevScale)));
  }""",
        r"""  const prevBase = baseScale;
  baseScale = Math.max(0.45, Math.min(viewW / REF_W, viewH / REF_H));
  uiScale = Math.max(0.35, baseScale * uiMult);
  document.documentElement.style.setProperty('--ui', uiScale.toFixed(4));
  if (prevBase && baseScale !== prevBase) {
    cam.zoom = Math.max(1.3 * baseScale, Math.min(3.8 * baseScale, cam.zoom * (baseScale / prevBase)));
  }""",
    ),
    (
        r"""  resizeCanvas(); cam.zoom = 2.1 * uiScale;""",
        r"""  resizeCanvas(); cam.zoom = 2.1 * baseScale;""",
    ),
    (
        r"""  cam.zoom = Math.max(1.3 * uiScale, Math.min(3.8 * uiScale, cam.zoom * (e.deltaY < 0 ? 1.12 : 0.89)));""",
        r"""  cam.zoom = Math.max(1.3 * baseScale, Math.min(3.8 * baseScale, cam.zoom * (e.deltaY < 0 ? 1.12 : 0.89)));""",
    ),
    (
        r"""const perfRow = perfIn.closest('label') || perfIn.parentElement;
if (perfRow) {
  perfRow.insertAdjacentHTML('afterend', '<div style="margin-top:8px;display:flex;align-items:center;justify-content:space-between;gap:8px"><label style="display:flex;align-items:center;gap:6px;cursor:pointer;margin:0"><input type="checkbox" id="set-tips"> Show Tutorial Tips</label><button type="button" class="btn" id="b-tips-reset" style="font-size:12px;padding:3px 9px">Reset Tips</button></div>');""",
        r"""const perfRow = perfIn.closest('label') || perfIn.parentElement;
if (perfRow) {
  perfRow.insertAdjacentHTML('beforebegin', '<div style="margin-top:8px;margin-bottom:8px"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px"><label for="set-ui" style="margin:0">UI Scale</label><span id="set-ui-val" style="color:var(--cyn)">100%</span></div><input id="set-ui" type="range" min="60" max="140" step="5" style="width:100%"></div>');
  const uiIn = document.getElementById('set-ui'), uiVal = document.getElementById('set-ui-val');
  const showUiScale = () => { uiVal.textContent = `${Math.round(uiMult * 100)}%`; };
  uiIn.value = Math.round(uiMult * 100); showUiScale();
  uiIn.oninput = () => {
    uiMult = uiIn.value / 100;
    showUiScale();
    try { localStorage.setItem('ui-scale', uiMult); } catch {}
    needResize = true;
    resizeCanvas();
    if (state) {
      layoutHand(true);
      const ps = state.p[state.myId];
      if (ps) renderDeckPile(state.pvpMode === 'guest' ? (ps.drawCount ?? 15) : ps.drawPile.length);
    }
  };
  uiIn.onchange = () => uiIn.blur();
  perfRow.insertAdjacentHTML('afterend', '<div style="margin-top:8px;display:flex;align-items:center;justify-content:space-between;gap:8px"><label style="display:flex;align-items:center;gap:6px;cursor:pointer;margin:0"><input type="checkbox" id="set-tips"> Show Tutorial Tips</label><button type="button" class="btn" id="b-tips-reset" style="font-size:12px;padding:3px 9px">Reset Tips</button></div>');""",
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

old_qzoom = r"""    cam.zoom = Math.max(1.3 * uiScale, Math.min(3.8 * uiScale, cam.zoom * Math.exp(zDir * rawDt * 1.1)));"""
new_qzoom = r"""    cam.zoom = Math.max(1.3 * baseScale, Math.min(3.8 * baseScale, cam.zoom * Math.exp(zDir * rawDt * 1.1)));"""
if old_qzoom in text:
    text = text.replace(old_qzoom, new_qzoom, 1)
    changed = True

if changed:
    path.write_bytes(text.replace("\n", nl).encode("utf-8"))
    print("Patched game.js: added UI Scale slider (60%–140%, default 100%).")
else:
    print("game.js is already patched.")