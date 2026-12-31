// coach.js — In-world tutorial tooltips: monument first, then gold vein + tree/rock side by side
import { getStructDef, getHeight, isoPos, mineOnVein } from './sim.js';

const MONUMENT_MSG = "Place a structure in a monument's zone of influence to gain a buff.";
const VEIN_MSG = 'Place a Mine over a gold vein to get its full gold output.';
const PROP_MSG = 'Trees and rocks can be destroyed for resources and gold! Select your units by left clicking and dragging over them, then click this to direct them here.';

let propHit = null; // screen rect + prop id of the tree/rock tooltip, so clicking the box works too

// progress lives on the match state, so every new match starts fresh
const progress = state => (state.coach ||= { monument:false, vein:false, prop:false, veinKey:null, propId:null });
const isChoppable = p => p.kind === 'tree' || p.kind === 'rock';

export function coachPropAt(state, x, y) {
  const h = propHit;
  if (!h || x < h.x || x > h.x + h.w || y < h.y || y > h.y + h.h) return null;
  return state.props.find(p => p.id === h.id) || null;
}

// call when the local player orders units onto a prop
export function coachPropOrdered(state, prop) {
  if (isChoppable(prop)) progress(state).prop = true;
}

export function drawCoachTips(ctx, data, state, cam, viewW, viewH) {
  propHit = null;
  if (window.SHOW_TIPS === false) return;
  const c = progress(state);
  const anchor = state.myId === 1 ? state.p1Start : state.p2Start;
  const toScreen = (gx, gy) => {
    const p = isoPos(gx, gy, getHeight(state, Math.floor(gx), Math.floor(gy)));
    return { x:(p.x - cam.x) * cam.zoom, y:(p.y - cam.y) * cam.zoom };
  };
  const distTo = (gx, gy) => Math.hypot(gx - anchor.gx, gy - anchor.gy);
  if (!anchor) return;

  if (state.towerBonus?.[state.myId]) c.monument = true;
  if (!c.monument && state.mapTowers?.length) {
    let best = null, bestD = Infinity;
    for (const mt of state.mapTowers) {
      const d = distTo(mt.gx + mt.w / 2, mt.gy + mt.h / 2);
      if (d < bestD) { bestD = d; best = mt; }
    }
    const pt = toScreen(best.gx + best.w / 2, best.gy + best.h / 2);
    drawBox(ctx, state, MONUMENT_MSG, pt, 68 * cam.zoom, viewW, viewH, viewH - 16, []);
    return; // the other two wait for this one
  }

  const top = (window.TOP_INSET || 0) + 10, bottom = viewH - (viewH > 500 ? 190 : 80);
  const boxes = [];

  if (!c.vein) {
    const mines = state.buildings.filter(b => b.owner === state.myId && (b.cardId === 'mine' || getStructDef(data, b.cardId)?.veinHalf));
    const key = v => `${v.gx},${v.gy}`;
    let vein = state.veins.find(v => key(v) === c.veinKey);
    // done when a mine covers the highlighted vein (or they found a vein before this tip ever showed)
    if (mines.some(b => vein ? mineOnVein({ veins:[vein] }, b) : mineOnVein(state, b))) c.vein = true;
    else {
      // move on if something else has been built there
      if (!vein || state.buildings.some(b => mineOnVein({ veins:[vein] }, b))) {
        const free = state.veins.filter(v => !state.buildings.some(b => mineOnVein({ veins:[v] }, b)));
        vein = free.sort((a, b) => distTo(a.gx, a.gy) - distTo(b.gx, b.gy))[0];
        c.veinKey = vein ? key(vein) : null;
      }
      if (vein) {
        const pt = toScreen(vein.gx + vein.w / 2, vein.gy + vein.h / 2);
        boxes.push(drawBox(ctx, state, VEIN_MSG, pt, 30 * cam.zoom, viewW, viewH, bottom, boxes));
      }
    }
  }

  if (!c.prop) {
    const at = p => toScreen(p.col + 1, p.r + 1);
    const inView = s => s.x >= 0 && s.x <= viewW && s.y >= top && s.y <= bottom;
    let prop = state.props.find(p => p.id === c.propId);
    // keep the same target while it is on screen; otherwise prefer the one nearest the view centre
    if (!prop || !inView(at(prop))) {
      let best = null, bestD = Infinity, bestSeen = false;
      for (const p of state.props) {
        if (!isChoppable(p)) continue;
        const s = at(p), seen = inView(s), d = Math.hypot(s.x - viewW / 2, s.y - viewH / 2);
        if ((seen && !bestSeen) || (seen === bestSeen && d < bestD)) { best = p; bestD = d; bestSeen = seen; }
      }
      // nothing in view: hold on to the current off-screen target instead of hopping around
      if (!prop || bestSeen) prop = best;
      c.propId = prop?.id ?? null;
    }
    if (prop) {
      const box = drawBox(ctx, state, PROP_MSG, at(prop), 36 * cam.zoom, viewW, viewH, bottom, boxes);
      propHit = { ...box, id: prop.id };
    }
  }
}

// one bobbing box with a pointer, clamped to the screen; returns the rect it used
function drawBox(ctx, state, msg, pt, lift, viewW, viewH, bottom, taken) {
  ctx.save();
  ctx.font = 'bold 11.5px "Quantico", monospace';
  const lines = [];
  let line = '';
  for (const w of msg.split(' ')) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > 236 && line) { lines.push(line); line = w; }
    else line = test;
  }
  if (line) lines.push(line);
  const lineH = 15, top = (window.TOP_INSET || 0) + 10;
  const w = Math.ceil(Math.max(...lines.map(l => ctx.measureText(l).width))) + 20;
  const h = lines.length * lineH + 12;
  const sy = pt.y - lift + Math.sin(state.time * 3.2) * 3.5;
  const x = Math.max(8, Math.min(viewW - w - 8, Math.round(pt.x - w / 2)));
  let y = Math.max(top, Math.min(bottom - h, Math.round(sy - h)));
  // don't stack two tips on top of each other
  for (const o of taken) {
    if (x < o.x + o.w && x + w > o.x && y < o.y + o.h + 10 && y + h + 10 > o.y) {
      y = o.y - h - 10 >= top ? o.y - h - 10 : o.y + o.h + 10;
    }
  }

  ctx.globalAlpha = Math.min(1, state.time * 1.5);
  ctx.fillStyle = 'rgba(14, 20, 36, 0.94)'; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#67e8f9'; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h);
  if (pt.y > y + h + 4) {
    const px = Math.max(x + 10, Math.min(x + w - 10, Math.round(pt.x)));
    ctx.fillStyle = '#67e8f9';
    ctx.beginPath(); ctx.moveTo(px - 6, y + h); ctx.lineTo(px + 6, y + h); ctx.lineTo(px, y + h + 7); ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = '#e0f2fe'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  lines.forEach((l, i) => ctx.fillText(l, x + w / 2, y + 17 + i * lineH));
  ctx.restore();
  return { x, y, w, h };
}
