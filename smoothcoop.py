from pathlib import Path

def patch_file(filename, patches):
    path = Path(filename)
    raw = path.read_bytes()
    nl = "\r\n" if b"\r\n" in raw else "\n"
    text = raw.decode("utf-8").replace("\r\n", "\n")

    changed = False
    for idx, (old, new) in enumerate(patches, 1):
        if new in text:
            continue
        if old not in text:
            raise SystemExit(f"Could not find target block #{idx} in {filename}.")
        text = text.replace(old, new, 1)
        changed = True

    if changed:
        path.write_bytes(text.replace("\n", nl).encode("utf-8"))
        print(f"Patched {filename}.")
    else:
        print(f"{filename} is already patched.")

patch_file("sim.js", [
    (
        r"""      if (u.tx !== undefined) { u.x += (u.tx - u.x) * 0.25; u.y += (u.ty - u.y) * 0.25; }""",
        r"""      if (u.tx !== undefined) { const k = 1 - Math.exp(-rawDt * 10); u.x += (u.tx - u.x) * k; u.y += (u.ty - u.y) * k; }""",
    ),
])

patch_file("pvp.js", [
    (
        r"""      nextU[i] = {
        id, owner, unitId, x: prev ? prev.x + (x - prev.x) * 0.45 : x, y: prev ? prev.y + (y - prev.y) * 0.45 : y, tx: x, ty: y,""",
        r"""      const snap = !prev || Math.hypot(x - prev.x, y - prev.y) > 180;
      nextU[i] = {
        id, owner, unitId, x: snap ? x : prev.x, y: snap ? y : prev.y, tx: x, ty: y,""",
    ),
])

patch_file("render.js", [
    (
        r"""  if (state.coop) {
    const partnerId = state.myId === 1 ? 2 : 1, pv = state.views?.[partnerId];
    if (pv) {
      ctx.save();
      ctx.strokeStyle = 'rgba(167, 139, 250, 0.28)';
      ctx.lineWidth = 1.5 / cam.zoom;
      ctx.strokeRect(pv.x, pv.y, pv.w, pv.h);
      ctx.restore();
    }""",
        r"""  if (state.coop) {
    const pc = getPartnerCam(state);
    if (pc) {
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < 36; i++) {
        const a = (i / 36) * Math.PI * 2;
        ctx[i ? 'lineTo' : 'moveTo'](pc.x + Math.cos(a) * 250, pc.y + Math.sin(a) * 250);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(167, 139, 250, 0.30)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(167, 139, 250, 0.55)';
      ctx.lineWidth = 2 / cam.zoom;
      ctx.stroke();
      ctx.restore();
    }""",
    ),
    (
        r"""function drawCoopIndicators(ctx, state, cam, viewW, viewH) {
  if (!state.coop) return;
  const now = performance.now(), top = (window.TOP_INSET || 0) + 48, bottom = viewH - (viewH > 500 ? 190 : 80);
  const cx = viewW / 2, cy = (top + bottom) / 2;
  const shape = (pts) => {
    ctx.beginPath(); pts.forEach(([px, py], i) => i ? ctx.lineTo(px, py) : ctx.moveTo(px, py));
    ctx.closePath(); ctx.fill();
  };

  const partnerId = state.myId === 1 ? 2 : 1, pv = state.views?.[partnerId];
  if (pv && pv.w > 0 && pv.h > 0) {
    const label = `P${partnerId}`;
    const sx = (pv.x + pv.w / 2 - cam.x) * cam.zoom, sy = (pv.y + pv.h / 2 - cam.y) * cam.zoom;""",
        r"""let partnerCam = { state: null, x: 0, y: 0, t: 0 };
function getPartnerCam(state) {
  if (!state.coop) return null;
  const partnerId = state.myId === 1 ? 2 : 1, pv = state.views?.[partnerId];
  if (!pv || !(pv.w > 0) || !(pv.h > 0)) return null;
  const tx = pv.x + pv.w / 2, ty = pv.y + pv.h / 2, now = performance.now();
  if (partnerCam.state !== state) {
    partnerCam = { state, x: tx, y: ty, t: now };
  } else {
    const dt = Math.min(0.1, Math.max(0, (now - partnerCam.t) / 1000));
    partnerCam.t = now;
    const k = 1 - Math.exp(-dt * 10);
    partnerCam.x += (tx - partnerCam.x) * k;
    partnerCam.y += (ty - partnerCam.y) * k;
  }
  return { id: partnerId, x: partnerCam.x, y: partnerCam.y };
}

function drawCoopIndicators(ctx, state, cam, viewW, viewH) {
  if (!state.coop) return;
  const now = performance.now(), top = (window.TOP_INSET || 0) + 48, bottom = viewH - (viewH > 500 ? 190 : 80);
  const cx = viewW / 2, cy = (top + bottom) / 2;
  const shape = (pts) => {
    ctx.beginPath(); pts.forEach(([px, py], i) => i ? ctx.lineTo(px, py) : ctx.moveTo(px, py));
    ctx.closePath(); ctx.fill();
  };

  const pc = getPartnerCam(state);
  if (pc) {
    const label = `P${pc.id}`;
    const sx = (pc.x - cam.x) * cam.zoom, sy = (pc.y - cam.y) * cam.zoom;""",
    ),
])