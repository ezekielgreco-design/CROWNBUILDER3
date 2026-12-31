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
        r"""export function addRing(state, x, y, r, color, netEv = true, fill = null, dur = 0.45) {
  state.effects.push({ type:'ring', x, y, r, color, fill, t:0, dur });
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 32) {
    state.netEvents.push({ t:'ring', x:Math.round(x), y:Math.round(y), r, col:color, ...(fill ? { f:fill, d:dur } : {}) });
  }
}""",
        r"""export function addRing(state, x, y, r, color, netEv = true, fill = null, dur = 0.45) {
  state.effects.push({ type:'ring', x, y, r, color, fill, t:0, dur });
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 32) {
    state.netEvents.push({ t:'ring', x:Math.round(x), y:Math.round(y), r, col:color, ...(fill ? { f:fill, d:dur } : {}) });
  }
}

export function addPing(state, owner, x, y, netEv = true) {
  (state.pings ||= []).push({ owner, x, y, t: 0, dur: 4.0 });
  if (state.pings.length > 8) state.pings.shift();
  if (netEv && state.pvpMode === 'host' && state.netEvents.length < 32) {
    state.netEvents.push({ t:'ping', ow: owner, x: Math.round(x), y: Math.round(y) });
  }
}""",
    ),
    (
        r"""  } else if (td.phase === 'cleanup') {
    const waveMobs = state.units.filter(u => u.isWave && !u.campWorker);
    if (waveMobs.length === 0) {
      td.phase = 'rest';
      td.phaseTimer = 7.0;
      td.portals = [];
      markFlowDirty(state, false);""",
        r"""  } else if (td.phase === 'cleanup') {
    const waveMobs = state.units.filter(u => u.isWave && !u.campWorker);
    if (waveMobs.length === 0) {
      const clearedWave = td.wave;
      td.phase = 'rest';
      td.phaseTimer = 7.0;
      td.portals = [];
      markFlowDirty(state, false);
      ui.onWaveClear?.(clearedWave);""",
    ),
    (
        r"""    for (let i = state.effects.length - 1; i >= 0; i--) if ((state.effects[i].t += rawDt) >= state.effects[i].dur) state.effects.splice(i, 1);
    return;""",
        r"""    for (let i = state.effects.length - 1; i >= 0; i--) if ((state.effects[i].t += rawDt) >= state.effects[i].dur) state.effects.splice(i, 1);
    for (let i = (state.pings?.length || 0) - 1; i >= 0; i--) if ((state.pings[i].t += rawDt) >= state.pings[i].dur) state.pings.splice(i, 1);
    return;""",
    ),
    (
        r"""  if (deckDirty) ui.onDeckDirty?.();
  for (let i = state.effects.length - 1; i >= 0; i--) if ((state.effects[i].t += dt) >= state.effects[i].dur) state.effects.splice(i, 1);""",
        r"""  if (deckDirty) ui.onDeckDirty?.();
  for (let i = state.effects.length - 1; i >= 0; i--) if ((state.effects[i].t += dt) >= state.effects[i].dur) state.effects.splice(i, 1);
  for (let i = (state.pings?.length || 0) - 1; i >= 0; i--) if ((state.pings[i].t += dt) >= state.pings[i].dur) state.pings.splice(i, 1);""",
    ),
])

patch_file("game.js", [
    (
        r"""  burnCardAtBldg, buyShopCard, rerollShopCards, getRerollCost, rollShop, shopPrice, addRing, sfxAt, stepSimulation""",
        r"""  burnCardAtBldg, buyShopCard, rerollShopCards, getRerollCost, rollShop, shopPrice, addPing, addRing, sfxAt, stepSimulation""",
    ),
    (
        r"""  onTierUp: (tier, dropped, leftC) => {
    if (state?.coop && state.pvpMode === 'host') state.netEvents.push({ t:'tier', a:[tier, dropped, leftC] });
    showTierToast(tier, dropped, leftC);
  },""",
        r"""  onTierUp: (tier, dropped, leftC) => {
    if (state?.coop && state.pvpMode === 'host') state.netEvents.push({ t:'tier', a:[tier, dropped, leftC] });
    showTierToast(tier, dropped, leftC);
  },
  onWaveClear: (wave) => {
    if (state?.coop && state.pvpMode === 'host') state.netEvents.push({ t:'wclear', w: wave });
    showToast(`Wave ${wave} Cleared`, '#4ade80', '#dcfce7', 'Next wave incoming soon...', 2800);
  },""",
    ),
    (
        r"""  if (e.code === 'KeyP' && !e.repeat && state) { state.peaceful[state.myId] = !state.peaceful[state.myId]; if (state.pvpMode === 'guest') window.NET.send({ type:'PEACE', val: state.peaceful[state.myId] }); sfxUI('order'); }""",
        r"""  if ((e.code === 'ControlLeft' || e.code === 'ControlRight') && !e.repeat && state?.coop && !state.over) {
    const sx = mouse.sx || viewW / 2, sy = mouse.sy || viewH / 2;
    const ix = sx / cam.zoom + cam.x, iy = sy / cam.zoom + cam.y;
    const g = isoToGridH(state, ix, iy);
    const wx = g.gx * TILE, wy = g.gy * TILE;
    if (state.pvpMode === 'guest') {
      addPing(state, state.myId, wx, wy, false);
      window.NET.send({ type:'PING_POS', x: Math.round(wx), y: Math.round(wy) });
    } else {
      addPing(state, state.myId, wx, wy, true);
    }
    addRing(state, wx, wy, 2.2, '#38bdf8', false, 'rgba(56,189,248,0.28)', 0.65);
    sfxUI('order');
  }
  if (e.code === 'KeyP' && !e.repeat && state) { state.peaceful[state.myId] = !state.peaceful[state.myId]; if (state.pvpMode === 'guest') window.NET.send({ type:'PEACE', val: state.peaceful[state.myId] }); sfxUI('order'); }""",
    ),
    (
        r"""    if (state.pvpMode === 'guest' && !state.over && (snapTimer -= dt) <= 0) { snapTimer = 0.25; window.NET?.send({ type:'VIEW', v: state.view }, true); }""",
        r"""    if (state.pvpMode === 'guest' && !state.over && (snapTimer -= dt) <= 0) { snapTimer = 0.1; window.NET?.send({ type:'VIEW', v: state.view }, true); }""",
    ),
])

patch_file("pvp.js", [
    (
        r"""  addRing, addText, applyCrater, applyFlood, applyRaise,""",
        r"""  addPing, addRing, addText, applyCrater, applyFlood, applyRaise,""",
    ),
    (
        r"""    type: 'SNAP', seed: state.seed, time: state.time, bns: state.bonuses, p2Peace: state.peaceful[me],
    td: state.coop ? (({ wave, tier, phase, phaseTimer, waveDur, portals }) => ({ wave, tier, phase, phaseTimer, waveDur, portals }))(state.td) : undefined,""",
        r"""    type: 'SNAP', seed: state.seed, time: state.time, bns: state.bonuses, p2Peace: state.peaceful[me],
    hv: state.coop && state.view ? { x:Math.round(state.view.x), y:Math.round(state.view.y), w:Math.round(state.view.w), h:Math.round(state.view.h) } : undefined,
    td: state.coop ? (({ wave, tier, phase, phaseTimer, waveDur, portals }) => ({ wave, tier, phase, phaseTimer, waveDur, portals }))(state.td) : undefined,""",
    ),
    (
        r"""  if (m.td) Object.assign(state.td, m.td);""",
        r"""  if (m.td) Object.assign(state.td, m.td);
  if (m.hv) (state.views ||= {})[1] = m.hv;""",
    ),
    (
        r"""    if (ev.t === 'tier') ui.onTierUp?.(...ev.a);""",
        r"""    if (ev.t === 'tier') ui.onTierUp?.(...ev.a);
    else if (ev.t === 'wclear') ui.onWaveClear?.(ev.w);
    else if (ev.t === 'ping') {
      addPing(state, ev.ow, ev.x, ev.y, false);
      addRing(state, ev.x, ev.y, 2.2, '#a78bfa', false, 'rgba(167,139,250,0.28)', 0.65);
      ui.onSfxUI?.('order');
    }""",
    ),
    (
        r"""  else if (msg.type === 'VIEW' && msg.v) (state.views ||= {})[me] = msg.v;""",
        r"""  else if (msg.type === 'VIEW' && msg.v) (state.views ||= {})[me] = msg.v;
  else if (msg.type === 'PING_POS') {
    addPing(state, me, msg.x, msg.y, false);
    addRing(state, msg.x, msg.y, 2.2, '#a78bfa', false, 'rgba(167,139,250,0.28)', 0.65);
    ui.onSfxUI?.('order');
  }""",
    ),
])

patch_file("render.js", [
    (
        r"""  drawRallyPoints(ctx, data, state, cam, mouse, rally);""",
        r"""  drawRallyPoints(ctx, data, state, cam, mouse, rally);

  if (state.coop) {
    const partnerId = state.myId === 1 ? 2 : 1, pv = state.views?.[partnerId];
    if (pv) {
      ctx.save();
      ctx.strokeStyle = 'rgba(167, 139, 250, 0.28)';
      ctx.lineWidth = 1.5 / cam.zoom;
      ctx.strokeRect(pv.x, pv.y, pv.w, pv.h);
      ctx.restore();
    }
    for (const pg of state.pings || []) {
      const col = pg.owner === state.myId ? '#38bdf8' : '#a78bfa';
      const pz = getHeight(state, Math.floor(pg.x / TILE), Math.floor(pg.y / TILE));
      const pFrac = pg.t / pg.dur, wave = (pg.t * 1.8) % 1, fade = Math.min(1, (1 - pFrac) * 2.5);
      const pt = isoPos(pg.x / TILE, pg.y / TILE, pz);
      ctx.save();
      if (pz) ctx.translate(0, -pz * ELEV_PX);
      ctx.globalAlpha = (1 - wave) * fade * 0.9;
      ART.drawIsoEllipse(ctx, pg.x / TILE, pg.y / TILE, 0.8 + wave * 2.4, null, col);
      ctx.globalAlpha = fade;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y - 12); ctx.lineTo(pt.x + 6, pt.y - 6);
      ctx.lineTo(pt.x, pt.y); ctx.lineTo(pt.x - 6, pt.y - 6);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }""",
    ),
    (
        r"""  drawCrystalAlerts(ctx, state, cam, viewW, viewH);""",
        r"""  drawCrystalAlerts(ctx, state, cam, viewW, viewH);
  drawCoopIndicators(ctx, state, cam, viewW, viewH);""",
    ),
    (
        r"""function drawOrbits(ctx, data, state, u, def, p) {""",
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
    const sx = (pv.x + pv.w / 2 - cam.x) * cam.zoom, sy = (pv.y + pv.h / 2 - cam.y) * cam.zoom;
    ctx.save();
    if (sx >= 0 && sx <= viewW && sy >= 0 && sy <= viewH) {
      ctx.fillStyle = 'rgba(18, 28, 36, 0.88)';
      ctx.fillRect(Math.round(sx - 16), Math.round(sy - 11), 32, 22);
      ctx.strokeStyle = '#a78bfa'; ctx.lineWidth = 2;
      ctx.strokeRect(Math.round(sx - 16), Math.round(sy - 11), 32, 22);
      ctx.fillStyle = '#ddd6fe'; ctx.font = 'bold 12px "Quantico", monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, Math.round(sx), Math.round(sy + 1));
    } else {
      const dx = sx - cx, dy = sy - cy;
      const k = Math.min((cx - 48) / Math.max(1, Math.abs(dx)), (bottom - top) / 2 / Math.max(1, Math.abs(dy)));
      const x = cx + dx * k, y = cy + dy * k, a = Math.atan2(dy, dx);
      const at = (ang, r) => [x + Math.cos(ang) * r, y + Math.sin(ang) * r];
      ctx.fillStyle = '#a78bfa';
      shape(Array.from({ length: 24 }, (_, i) => at(i / 24 * Math.PI * 2, 15)));
      shape([at(a, 28), at(a - 0.42, 19), at(a + 0.42, 19)]);
      ctx.fillStyle = '#091015'; ctx.font = 'bold 13px "Quantico", monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, x, y + 1);
    }
    ctx.restore();
  }

  for (const pg of state.pings || []) {
    if (pg.owner === state.myId) continue;
    const pz = getHeight(state, Math.floor(pg.x / TILE), Math.floor(pg.y / TILE));
    const pt = isoPos(pg.x / TILE, pg.y / TILE, pz);
    const sx = (pt.x - cam.x) * cam.zoom, sy = (pt.y - cam.y) * cam.zoom;
    if (sx >= 0 && sx <= viewW && sy >= 0 && sy <= viewH) continue;
    const dx = sx - cx, dy = sy - cy;
    const k = Math.min((cx - 48) / Math.max(1, Math.abs(dx)), (bottom - top) / 2 / Math.max(1, Math.abs(dy)));
    const x = cx + dx * k, y = cy + dy * k, a = Math.atan2(dy, dx), pulse = 1 + Math.sin(now / 110) * 0.08;
    const at = (ang, r) => [x + Math.cos(ang) * r * pulse, y + Math.sin(ang) * r * pulse];
    ctx.save();
    ctx.fillStyle = '#a78bfa';
    shape(Array.from({ length: 28 }, (_, i) => at(i / 28 * Math.PI * 2, 18)));
    shape([at(a, 36), at(a - 0.4, 23), at(a + 0.4, 23)]);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 24px "Quantico", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('!', x, y + 8);
    ctx.restore();
  }
}

function drawOrbits(ctx, data, state, u, def, p) {""",
    ),
])