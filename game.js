
// game.js — Entry Point, Cached Card Art, Edge Motes on High Foils, Throttled Tooltip Picking & Main Loop
import { createGLContext } from './glcanvas.js';
import { TILE, SOFT_HAND, DRAW_INT, RES_INFO, PROP_DEFS, loadGameData, parseSpellEffects } from './data.js';
import {
  FAITH_DMG_PER, getStructDef, getCardBuffs, getUnitTotemMult, getHeight, isoPos, getBldgAt, getTowerAt, getPropAt, mineOnVein, isVein, hasScaleDmg, scaleDmgLabel, unitGainMult, adjBldgs,
  findOpenSpot, canPlace, demolishBuilding, initMatch, giveCardToHand, playHandCard, reorderHandCard, removeFromHand, isWorker,
  burnCardAtBldg, buyShopCard, rerollShopCards, getRerollCost, rollShop, shopPrice, addPing, addRing, sfxAt, stepSimulation
} from './sim.js';
import { mountTray, tipIcons, unitDef, unitUpsTip } from './upgrades.js';
import { encodeWorld, decodeWorld } from './share.js';
import { sendHostSnapshot, applyGuestSnapshot, handleHostAction } from './pvp.js';
import { castEarth, moveEarth } from './earth.js';
import { castGem, moveGem, bldgRates, isTroopSpawner, setRallyPoint } from './sim.js';
import { isoToGridH, draw } from './render.js';
import { coachPropAt, coachPropOrdered } from './coach.js';

for (const [k, v] of [['--bg','#070B14'],['--panel','#0E1424'],['--panel2','#141D33'],['--bd','#253457'],['--bd-hi','#3A5285'],['--mut','#8FA3C7']]) {
  document.documentElement.style.setProperty(k, v);
}
const cvs = document.getElementById('game'), ctx = createGLContext(cvs) || cvs.getContext('2d');
let ditherMode = 0;
try { ditherMode = Number(localStorage.getItem('dither')) || 0; } catch {}
ctx.setDither?.(ditherMode);
if (ctx?.dropTexture && window.ART?.setTextureDropper) window.ART.setTextureDropper(ctx.dropTexture);
const sfxUI = (k) => { if (window.SFX) window.SFX.playUI(k); };

const REF_W = 1625, REF_H = 1166;
let uiScale = 1, baseScale = 1, uiMult = 1;
try { const v = Number(localStorage.getItem('ui-scale')); if (v >= 0.6 && v <= 1.4) uiMult = v; } catch {}

let data = null, state = null, terrainCvs = null, worldSz = { w:0, h:0 }, curGameMode = 'skirmish';
let viewW = 1200, viewH = 600, cam = { x:0, y:0, zoom:2.1 }, speedMult = 1, paused = false;
let snapTimer = 0, chestAutoTimer = 0, toastTimer = null, bannerTimer = null, rematch = { me:false, op:false }, pingT = 0;
let keys = {}, dragCard = null, rightDrag = null, shopOpen = false, chestOpen = false;
let mouse = { sx:0, sy:0, ix:0, iy:0, wx:0, wy:0, gx:-1, gy:-1, down:false, dragStart:null, dragging:false };
let lastErr = '';
let rotateHintCount = 0, unitHoverHintCount = 0, hoveredFriendly = false, showUnitHoverHint = false;
let selectedBldgId = null, rangeBldgId = null;
let rallyDrag = null; // { id, x, y, active }: a rally point being dragged out of a spawner
let rallyAtPress = null; // building whose rally point was on screen when the button went down
const rallyFlash = new Map(); // spawner id -> when its rally point was placed
let lastSpawnerClick = { id:null, t:0 };
const DOUBLE_CLICK_MS = 400;

for (const el of document.querySelectorAll('#topbar [data-icon], #b-shop [data-icon]')) {
  const img = new Image();
  img.className = 'res-icon'; img.alt = el.textContent;
  img.onload = () => el.replaceChildren(img);
  img.src = `assets/${el.dataset.icon}.png`;
}

// cosmetics: card back choice links cardframe-<type>[n].png and your own themed building sprites (<name>[n].png)
const FRAME_TYPES = ['building', 'unit', 'spell'];
let cardBack = 'assets/cardback.png', myStyle = '', remoteStyle = '';
const hasImage = src => new Promise(done => {
  const img = new Image();
  img.onload = () => done(true);
  img.onerror = () => done(false);
  img.src = src;
});
// looks for the unnumbered original, then 1, 2, 3... until a number has no files
async function findStyles(files) {
  const found = new Map();
  for (let n = 0; n <= 30; n++) {
    const id = n ? String(n) : '';
    const list = files(id), ok = await Promise.all(list.map(([, src]) => hasImage(src)));
    const have = Object.fromEntries(list.filter((_, i) => ok[i]));
    if (Object.keys(have).length) found.set(id, have);
    else if (n) break;
  }
  return found;
}
let hudSpriteRefresh = false;
window.ART?.setSpriteLoadHandler?.(() => {
  if (!state || hudSpriteRefresh) return;
  hudSpriteRefresh = true;
  requestAnimationFrame(() => {
    hudSpriteRefresh = false;
    if (state) renderHUD();
  });
});
const cosmeticReady = (async () => {
  const backStyles = await findStyles(id => [['back', `assets/cardback${id}.png`]]);
  const ids = new Set(['', ...backStyles.keys()]);
  const frameStyles = new Map();
  await Promise.all([...ids].map(async id => {
    const list = FRAME_TYPES.map(type => [type, `assets/cardframe-${type}${id}.png`]);
    const ok = await Promise.all(list.map(([, src]) => hasImage(src)));
    frameStyles.set(id, Object.fromEntries(list.filter((_, i) => ok[i])));
  }));

  const applyStyle = id => {
    myStyle = id || '';
    const backSet = backStyles.get(id);
    if (backSet?.back) {
      cardBack = backSet.back;
      for (const img of document.querySelectorAll('img[data-cardback]')) { img.style.display = ''; img.src = cardBack; }
    }
    const frames = frameStyles.get(id) || {}, base = frameStyles.get('') || {};
    for (const type of FRAME_TYPES) {
      const src = frames[type] || base[type];
      if (src) document.documentElement.style.setProperty(`--frame-${type}`, `url("${src}")`);
      else document.documentElement.style.removeProperty(`--frame-${type}`);
      document.documentElement.classList.toggle(`frame-${type}`, !!src);
    }
    if (state) {
      (state.styles ||= { 1: '', 2: '' })[state.myId] = myStyle;
      window.ART?.setPlayerStyles?.(state.styles);
      if (state.pvpMode) window.NET?.send({ type:'STYLE', s: myStyle });
      renderHUD();
    } else {
      window.ART?.setPlayerStyles?.({ 1: myStyle, 2: '' });
    }
  };

  const select = document.getElementById('set-back');
  if (backStyles.size && select) {
    select.replaceChildren(...[...backStyles.keys()].map(id => new Option(id ? `Style ${id}` : 'Default', id)));
    let saved = '';
    try { saved = localStorage.getItem('card-back') || ''; } catch {}
    select.value = backStyles.has(saved) ? saved : backStyles.keys().next().value;
    select.onchange = () => {
      applyStyle(select.value);
      select.blur();
      try { localStorage.setItem('card-back', select.value); } catch {}
    };
    applyStyle(select.value);
  } else {
    applyStyle('');
  }
})();

let needResize = true, lastTopH = -1;
window.addEventListener('resize', () => { needResize = true; });
function updateTopInset() {
  const topH = Math.ceil(document.getElementById('topbar').getBoundingClientRect().height);
  if (topH !== lastTopH) {
    lastTopH = topH;
    window.TOP_INSET = topH;
    document.documentElement.style.setProperty('--top-h', `${topH}px`);
  }
}
function resizeCanvas() {
  if (!needResize) return false;
  needResize = false;
  const wrap = document.getElementById('wrap');
  const dpr = 1;
  cvs.style.imageRendering = Number.isInteger(window.devicePixelRatio) ? 'pixelated' : 'auto';
  viewW = wrap.clientWidth || 1200; viewH = wrap.clientHeight || 600;
  const prevBase = baseScale;
  baseScale = Math.max(0.45, Math.min(viewW / REF_W, viewH / REF_H));
  uiScale = Math.max(0.35, baseScale * uiMult);
  document.documentElement.style.setProperty('--ui', uiScale.toFixed(4));
  if (prevBase && baseScale !== prevBase) {
    cam.zoom = Math.max(1.3 * baseScale, Math.min(3.8 * baseScale, cam.zoom * (baseScale / prevBase)));
  }
  updateTopInset();
  const pw = Math.round(viewW * dpr), ph = Math.round(viewH * dpr);
  if (cvs.width !== pw || cvs.height !== ph) { cvs.width = pw; cvs.height = ph; return true; }
  return false;
}

function clampCam() {
  if (!worldSz.w) return;
  const vw = viewW / cam.zoom, vh = viewH / cam.zoom;
  cam.x = Math.max(-140, Math.min(Math.max(0, worldSz.w - vw + 140), cam.x));
  cam.y = Math.max(-120, Math.min(Math.max(0, worldSz.h - vh + 120), cam.y));
}

function showToast(text, borderColor = '#38bdf8', textColor = '#e0f2fe', subText = '', dur = 3200) {
  const el = document.getElementById('tier-toast');
  if (!el) return;
  el.style.borderColor = borderColor;
  el.style.color = textColor;
  el.textContent = text;
  if (subText) {
    const sub = document.createElement('span');
    sub.className = 'toast-sub';
    sub.textContent = subText;
    el.appendChild(sub);
  }
  el.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.display = 'none'; }, dur);
}

function showCenterBanner(show, dur = 3200) {
  const el = document.getElementById('center-banner');
  el.style.display = show ? 'block' : 'none';
  clearTimeout(bannerTimer);
  if (show) bannerTimer = setTimeout(() => { el.style.display = 'none'; }, dur);
}

function showTierToast(tier, dropped = false, crystalsLeft = 0) {
  if (dropped) {
    const rem = crystalsLeft === 1 ? '1 Remaining Crystal' : `${crystalsLeft} Remaining Crystals`;
    showToast(`Crystal Destroyed. ${rem}`, '#38bdf8', '#a5f3fc', 'A chest appears to help you…', 4600);
    sfxUI('lose');
  }
}

let inFlightDraws = [], lastDrawAnimAt = 0, drawBurst = 0, lastDrawState = null, lastDrawLa = 0;

function flyDrawAnim(cid, fast = false) {
  const c = data?.CARDS[cid]; if (!c || !state) return;
  const ps = state.p[state.myId];
  if (lastDrawState !== state) { lastDrawState = state; lastDrawLa = ps.la || 0; }
  const curLa = ps.la || 0;
  const side = curLa !== lastDrawLa ? 'left' : 'right';
  lastDrawLa = curLa;

  const now = performance.now(), spd = fast ? 0.5 : 1;
  drawBurst = (now - lastDrawAnimAt < 80) ? drawBurst + 1 : 0;
  lastDrawAnimAt = now;
  const delay = Math.round(drawBurst * 128 * spd), dur = Math.round(980 * spd);
  const left = ps.hl || 0, right = ps.hand.length - left;
  const flight = { id: cid, side, expires: now + delay + dur + 120, el: null };
  inFlightDraws.push(flight);

  const finish = (wrap) => {
    const wr = wrap?.getBoundingClientRect();
    wrap?.remove();
    const idx = inFlightDraws.indexOf(flight);
    if (idx !== -1) inFlightDraws.splice(idx, 1);
    const el = flight.el;
    if (!el) return;
    el.style.visibility = '';
    if (!wr || !el.isConnected || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const er = el.getBoundingClientRect();
    if (!(er.width > 0)) return;
    const scale = uiScale || 1, ox = (wr.left - er.left) / scale, oy = (wr.top - er.top) / scale;
    if (Math.hypot(ox, oy) < 2) return;
    el.getAnimations?.().forEach(a => { if (a.id === 'land') a.cancel(); });
    el.animate?.(
      [{ transform:`translate(${ox.toFixed(1)}px,${oy.toFixed(1)}px)` }, { transform:'translate(0px,0px)' }],
      { id:'land', duration:255, easing:'cubic-bezier(0.22, 1, 0.36, 1)', composite:'add' }
    );
  };

  requestAnimationFrame(() => {
    let wrap = null;
    try {
      const deckEl = document.getElementById('deck-pile');
      const origin = (deckEl && deckEl.getBoundingClientRect().width > 0 ? deckEl : document.getElementById('hud-side')).getBoundingClientRect();
      const rowEl = document.getElementById('hand-row').getBoundingClientRect();
      const tr = flight.el ? flight.el.getBoundingClientRect() : null;
      const sx = origin.left, sy = origin.top;
      const dw = origin.width || 150 * uiScale, dh = origin.height || 210 * uiScale;
      const mid = window.innerWidth / 2;
      const tx = tr ? tr.left : Math.max(6, Math.min(window.innerWidth - dw, side === 'left' ? mid - left * dw : mid + (right - 1) * dw));
      const ty = tr ? tr.top : rowEl.top;
      const dx = tx - sx, dy = ty - sy;

      wrap = document.createElement('div');
      wrap.style.cssText = `position:fixed;left:${sx}px;top:${sy}px;width:${dw}px;height:${dh}px;z-index:60;pointer-events:none;perspective:900px;visibility:${delay ? 'hidden' : 'visible'}`;
      const flipper = document.createElement('div');
      flipper.style.cssText = 'position:relative;width:100%;height:100%;transform-style:preserve-3d';
      const back = document.createElement('div');
      back.style.cssText = 'position:absolute;inset:0;backface-visibility:hidden;transform:rotateY(0deg)';
      back.innerHTML = `<img data-cardback src="${cardBack}" alt="" style="width:100%;height:100%;display:block;object-fit:contain;image-rendering:pixelated;filter:drop-shadow(3px 5px 6px rgba(0,0,0,0.75))" onerror="this.style.display='none'">`;
      const front = document.createElement('div');
      front.style.cssText = 'position:absolute;inset:0;backface-visibility:hidden;transform:rotateY(180deg)';
      const frontCard = buildCardEl(c, false);
      frontCard.style.margin = '0';
      frontCard.style.pointerEvents = 'none';
      front.appendChild(frontCard);
      flipper.append(back, front);
      wrap.appendChild(flipper);
      document.body.appendChild(wrap);

      const fw = frontCard.offsetWidth || (dw / (uiScale || 1));
      frontCard.style.transformOrigin = 'top left';
      frontCard.style.transform = `scale(${(dw / fw).toFixed(4)})`;

      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (still) {
        if (delay) setTimeout(() => { if (wrap) wrap.style.visibility = 'visible'; }, delay);
        wrap.animate([{ transform:`translate(${dx}px,${dy}px)`, opacity:0.9 }, { transform:`translate(${dx}px,${dy}px)`, opacity:1 }], { duration:180, delay, fill:'forwards' });
        setTimeout(() => finish(wrap), delay + 196);
      } else {
        flipper.animate([
          { transform:'rotateY(0deg) rotateZ(-5deg)', offset:0 },
          { transform:'rotateY(16deg) rotateZ(-5deg)', offset:0.36 },
          { transform:'rotateY(90deg) rotateZ(-2deg)', offset:0.58 },
          { transform:'rotateY(180deg) rotateZ(0deg)', offset:0.78 },
          { transform:'rotateY(180deg) rotateZ(0deg)', offset:1 }
        ], { duration:dur, delay, easing:'ease-in-out', fill:'forwards' });

        const t0 = performance.now() + delay;
        const smooth = t => t * t * (3 - 2 * t);
        const easeTravel = u => u < 0.30 ? 0.10 * smooth(u / 0.30) : (u < 0.74 ? 0.10 + 0.35 * smooth((u - 0.30) / 0.44) : 0.45 + 0.55 * smooth((u - 0.74) / 0.26));
        let peeled = false, curTx = tx, curTy = ty;

        const stepFlight = (nowT) => {
          if (!wrap.isConnected) return;
          if (nowT < t0) { requestAnimationFrame(stepFlight); return; }
          if (!peeled) {
            peeled = true;
            wrap.style.visibility = 'visible';
            deckEl?.lastElementChild?.animate?.([{ transform:'translateY(-10px)' }, { transform:'none' }], { duration:Math.round(280 * spd), easing:'ease-out' });
          }
          const liveTr = flight.el?.isConnected ? flight.el.getBoundingClientRect() : null;
          if (liveTr && liveTr.width > 0) { curTx = liveTr.left; curTy = liveTr.top; }
          const u = Math.min(1, (nowT - t0) / dur);
          const e = easeTravel(u);
          const arc = Math.sin(Math.pow(u, 0.85) * Math.PI) * 100 * uiScale;
          const sc = 1 + Math.sin(u * Math.PI) * 0.14;
          wrap.style.transform = `translate(${((curTx - sx) * e).toFixed(1)}px,${((curTy - sy) * e - arc).toFixed(1)}px) scale(${sc.toFixed(3)})`;
          if (u < 1) requestAnimationFrame(stepFlight);
          else finish(wrap);
        };
        requestAnimationFrame(stepFlight);
      }
    } catch {
      finish(wrap);
    }
  });
}

function openChestModal(choices) {
  if (!choices || !choices.length) return;
  chestOpen = true; chestAutoTimer = state.pvpMode ? 12 : 0; sfxUI('chest');
  const row = document.getElementById('chest-row'); row.innerHTML = '';
  for (const id of choices) {
    const c = data.CARDS[id]; if (!c) continue;
    const div = document.createElement('div');
    div.className = `card ${cardColor(c)}${foilClass(c)}`;
    div.innerHTML = `<div class="ctop"><span class="cname">${c.name}</span></div>`;
    const art = makeArt(c);
    const tag = document.createElement('div'); tag.className = 'ctag';
    tag.innerHTML = `<span>${c.kind === 'building' ? 'structure' : c.kind}</span>${rarityTag(c)}`;
    const desc = document.createElement('div'); desc.className = 'cdesc'; desc.innerHTML = `<span>${c.desc}</span>`;
    const scan = document.createElement('div'); scan.className = 'crt-scan';
    if (MOTE_RARITIES.has(rarityKey(c))) {
      const motes = document.createElement('div'); motes.className = 'card-motes';
      div.append(art, tag, desc, scan, motes);
    } else {
      div.append(art, tag, desc, scan);
    }
    div.onclick = () => {
      sfxUI('buy');
      if (state.pvpMode === 'guest') window.NET.send({ type:'CHEST_PICK', id }); else giveCardToHand(data, state, ui, 1, id);
      chestOpen = false; document.getElementById('chest-modal').style.display = 'none';
    };
    row.appendChild(div);
  }
  document.getElementById('chest-modal').style.display = 'flex';
}

mountTray(() => ({ data, state }));

const ui = {
  onHudDirty: () => renderHUD(),
  onDeckDirty: () => {
    if (!state) return;
    const ps = state.p[state.myId];
    const dc = state.pvpMode === 'guest' ? (ps.drawCount ?? 15) : ps.drawPile.length;
    document.getElementById('u-deck').textContent = dc;
    document.getElementById('u-disc').textContent = state.pvpMode === 'guest' ? (ps.discCount ?? 0) : ps.discardPile.length;
    renderDeckPile(dc);
  },
  onDrawAnim: (cid, fast) => flyDrawAnim(cid, fast),
  onSfxUI: (k) => sfxUI(k),
  onTierUp: (tier, dropped, leftC) => {
    if (state?.coop && state.pvpMode === 'host') state.netEvents.push({ t:'tier', a:[tier, dropped, leftC] });
    showTierToast(tier, dropped, leftC);
  },
  onWaveClear: (wave) => {
    if (state?.coop && state.pvpMode === 'host') state.netEvents.push({ t:'wclear', w: wave });
    showToast(`Wave ${wave} Cleared`, '#4ade80', '#dcfce7', 'Next wave incoming soon...', 2800);
  },
  onKingdom: (m) => {
    const msgs = {
      10: ['Kingdom 10!', '+1 Shop Slot unlocked'],
      20: ['Kingdom 20!', '+10% Faster Card Draw'],
      30: ['Kingdom 30!', '+1 Shop Slot unlocked!'],
      40: ['Kingdom 40!', 'Kingdom Dragon Unlocked!']
    };
    const pair = msgs[m];
    if (pair) { showToast(pair[0], '#f5c451', '#fef08a', pair[1], 4200); sfxUI('chest'); }
  },
  onChestOpen: (choices) => openChestModal(choices),
  onReseedGuest: (seed, mapType) => initGame('guest', seed, curGameMode, mapType),
  onGameOver: (won) => {
    if (state?.won) { sfxUI('win'); showWin(); return; } // beat the CPU: keep playing
    closeBldgPanel();
    shopOpen = false; chestOpen = false;
    document.getElementById('shop-modal').style.display = 'none';
    document.getElementById('chest-modal').style.display = 'none';
    sfxUI(won ? 'win' : 'lose');
    if (state?.gameMode === 'defense') {
      document.getElementById('otitle').textContent = 'CRYSTALS SHATTERED';
      document.getElementById('otitle').style.color = '#fb7185';
      document.getElementById('omsg').textContent = `Survived to Wave ${state.td?.wave || 1}.`;
    } else {
      document.getElementById('otitle').textContent = won ? 'VICTORY!' : 'DEFEAT';
      document.getElementById('otitle').style.color = won ? '#4ade80' : '#fb7185';
      document.getElementById('omsg').textContent = won ? 'All enemy buildings destroyed!' : 'Your buildings were destroyed.';
    }
    document.getElementById('overlay').style.display = 'flex';
    if (state?.pvpMode === 'host') sendHostSnapshot(data, state, true);
  }
};

// display none -> flex restarts the fade each time
function showWin() { document.getElementById('win-float').style.display = 'flex'; }

const SKIRMISH_DIFFS = ['chill', 'easy', 'normal', 'hard'];
let skirmishDiff = 'easy';
try { const v = localStorage.getItem('skirmish-diff'); if (SKIRMISH_DIFFS.includes(v)) skirmishDiff = v; } catch {}
function setSkirmishDiff(v) {
  skirmishDiff = v;
  try { localStorage.setItem('skirmish-diff', v); } catch {}
}

// 'random' follows the odds; anything else forces that layout on new matches
let mapPref = 'random';
try { mapPref = localStorage.getItem('map-type') || 'random'; } catch {}

// a PvP/co-op guest is always told the type by the host
function initGame(mode = null, seedOverride = null, gameMode = curGameMode, mapType = mapPref) {
  curGameMode = mode && gameMode !== 'defense' ? 'skirmish' : gameMode;
  const diff = !mode && curGameMode === 'skirmish' ? skirmishDiff : 'normal';
  dragCard = null; shopOpen = false; chestOpen = false; paused = false; speedMult = 1;
  hoveredFriendly = false; showUnitHoverHint = false;
  closeBldgPanel();
  rallyDrag = null; rallyFlash.clear(); lastSpawnerClick = { id:null, t:0 };
  rematch = { me:false, op:false };
  clearTimeout(toastTimer);
  const toastEl = document.getElementById('tier-toast'); if (toastEl) toastEl.style.display = 'none';
  const unitHintEl = document.getElementById('unit-hint'); if (unitHintEl) unitHintEl.style.display = 'none';
  const againBtn = document.getElementById('b-again');
  againBtn.disabled = false;
  againBtn.textContent = mode ? 'Play Again (Rematch)' : 'Play Again';

  ['b-pause'].forEach(id => { const el = document.getElementById(id); if (el) el.disabled = !!mode; });
  document.getElementById('b-share').style.display = mode ? 'none' : '';
  document.getElementById('share-modal').style.display = 'none';
  document.getElementById('b-skirmish').classList.toggle('selected', !mode && curGameMode === 'skirmish');
  const diffSel = document.getElementById('s-diff');
  diffSel.value = skirmishDiff;
  diffSel.style.display = !mode && curGameMode === 'skirmish' ? '' : 'none';
  document.getElementById('b-defense').classList.toggle('selected', !mode && curGameMode === 'defense');
  document.getElementById('b-pvp').classList.toggle('selected', !!mode && curGameMode !== 'defense');
  document.getElementById('b-coop').classList.toggle('selected', !!mode && curGameMode === 'defense');
  document.getElementById('pill-wave').style.display = curGameMode === 'defense' ? '' : 'none';
  document.getElementById('b-pause').classList.remove('active');
  document.getElementById('b-pvp').textContent = mode && curGameMode !== 'defense' ? `⚔ PvP (${window.NET.getCode()})` : '⚔ PvP';
  document.getElementById('b-coop').textContent = mode && curGameMode === 'defense' ? `Co-op (${window.NET.getCode()})` : 'Co-op';
  document.getElementById('b-pvp-leave').style.display = mode ? 'inline-block' : 'none';
  ['ghost','drag-card-float','shop-modal','chest-modal','overlay','win-float'].forEach(id => document.getElementById(id).style.display = 'none');

  if (!mode) remoteStyle = '';
  const res = initMatch(data, ui, { mode, diff, seedOverride, gameMode: curGameMode, mapType });
  state = res.state;
  state.styles = {
    1: state.myId === 1 ? myStyle : remoteStyle,
    2: state.myId === 2 ? myStyle : remoteStyle
  };
  window.ART?.setPlayerStyles?.(state.styles);
  if (diff === 'chill') state.peaceful[2] = true; // Peaceful: the CPU holds fire
  terrainCvs = res.terrainCvs;
  if (mode === 'host') window.NET.send({ type:'SEED', seed: state.seed, gameMode: curGameMode, mapType: state.mapType, style: myStyle });
  else if (mode === 'guest') window.NET.send({ type:'STYLE', s: myStyle });

  worldSz = window.ART.getWorldSize(state.cols, state.rows);
  needResize = true;
  resizeCanvas(); cam.zoom = 2.1 * baseScale;
  const anchor = state.myId === 1 || state.coop ? state.p1Start : state.p2Start;
  const p0 = isoPos(anchor.gx + 2, anchor.gy + 2, getHeight(state, anchor.gx + 2, anchor.gy + 2));
  cam.x = p0.x - (viewW / cam.zoom) * (state.myId === 1 ? 0.35 : 0.65);
  cam.y = p0.y - (viewH / cam.zoom) * 0.5;
  if (state.coop && state.myId === 2) cam.y += 220;
  clampCam();
  state.view = { x: cam.x, y: cam.y, w: viewW / cam.zoom, h: viewH / cam.zoom };
  renderHUD();
  showCenterBanner(curGameMode === 'defense');
}

const cardColor = c => `${c.starter ? 'c-starter' : `c-${c.kind}`} f-${c.kind}`;
const rarityKey = c => String(c.rarity || '').trim().toLowerCase();
const FOIL_STYLES = { 'ultra rare':' foil-ultra', 'secret rare':' foil-secret', 'mythic rare':' foil-mythic' };
const MOTE_RARITIES = new Set(['ultra rare', 'mythic rare', 'secret rare']);
const foilClass = c => ['', 'common'].includes(rarityKey(c)) ? '' : ` foil${FOIL_STYLES[rarityKey(c)] || ''}`;
function rarityTag(c) {
  const k = rarityKey(c);
  if (!k) return '';
  const tier = k === 'common' ? 'r-common' : k === 'rare' ? 'r-rare' : k === 'ultra rare' ? 'r-ultra' : k === 'secret rare' ? 'r-secret' : k === 'mythic rare' ? 'r-mythic' : 'r-rainbow';
  return `<span class="crarity"><span class="${tier}">${c.rarity}</span></span>`;
}

const CARD_ART_CACHE = new Map();
function makeArt(c) {
  const sVer = window.ART.getSpriteVer?.() ?? 0;
  let cached = CARD_ART_CACHE.get(c.id);
  if (!cached || cached.ver !== sVer) {
    const src = cached ? cached.cvs : document.createElement('canvas');
    src.width = 130; src.height = 100;
    window.ART.paintCardArt(src, c);
    cached = { cvs: src, ver: sVer };
    CARD_ART_CACHE.set(c.id, cached);
  }
  const art = document.createElement('canvas');
  art.className = 'art'; art.width = 130; art.height = 100;
  art.getContext('2d').drawImage(cached.cvs, 0, 0);
  return art;
}

document.addEventListener('pointermove', e => {
  const card = e.target.closest?.('.card.foil');
  if (!card) return;
  const r = card.getBoundingClientRect();
  const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
  card.style.setProperty('--mx', `${x * 100}%`);
  card.style.setProperty('--my', `${y * 100}%`);
  card.style.setProperty('--rx', `${(0.5 - y) * 14}deg`);
  card.style.setProperty('--ry', `${(x - 0.5) * 18}deg`);
});

function buildCardEl(c, isShop = false) {
  const div = document.createElement('div');
  div.className = `card ${cardColor(c)}${foilClass(c)}`;
  div.dataset.cid = c.id;
  div.innerHTML = `<div class="ctop"><span class="cname">${c.name}</span></div>`;
  const art = makeArt(c);
  const tag = document.createElement('div'); tag.className = 'ctag';
  const baseTag = c.kind === 'building' ? 'structure' : c.kind;
  tag.innerHTML = `<span>${baseTag}</span>${rarityTag(c)}`;
  const desc = document.createElement('div'); desc.className = 'cdesc';
  const cb = (state && c.kind === 'spell') ? getCardBuffs(data, state, state.myId, c.id) : { dmg:0, rad:0 };
  if (cb.dmg > 0 || cb.rad > 0) {
    const parts = [];
    if (cb.dmg > 0) parts.push(`+${cb.dmg} DMG`);
    if (cb.rad > 0) parts.push(`+${cb.rad} AoE`);
    desc.innerHTML = `<span>${c.desc} <span style="color:var(--grn);font-weight:700">(${parts.join(', ')})</span></span>`;
  } else {
    desc.innerHTML = `<span>${c.desc}</span>`;
  }
  const effs = c.kind === 'spell' ? parseSpellEffects(c) : null;
  if (effs && hasScaleDmg(effs)) { // live damage number, refreshed with the HUD
    const live = document.createElement('span');
    live.className = 'faith-dmg';
    live.dataset.cid = c.id;
    live.style.cssText = 'color:var(--gold);font-weight:700';
    live.textContent = state ? scaleDmgLabel(state, state.myId, effs) : '';
    desc.append(live);
  }
  const scan = document.createElement('div'); scan.className = 'crt-scan';
  if (MOTE_RARITIES.has(rarityKey(c))) {
    const motes = document.createElement('div'); motes.className = 'card-motes';
    div.append(art, tag, desc, scan, motes);
  } else {
    div.append(art, tag, desc, scan);
  }
  return div;
}

function syncDrag() {
  if (!dragCard) return;
  const la = state.p[state.myId].la || 0, shift = la - dragCard.la;
  dragCard.curIdx += shift; dragCard.origIdx += shift; dragCard.la = la;
}

let handAnchor = { state:null, count:0, bias:0 };
function handWidth(hr) {
  const shown = [...hr.children].filter(el => !el.classList.contains('out'));
  const css = getComputedStyle(hr), gap = parseFloat(css.columnGap) || 0;
  const pad = parseFloat(css.paddingLeft) + parseFloat(css.paddingRight);
  return shown.reduce((w, el) => w + el.offsetWidth + (parseFloat(el.style.marginLeft) || 0) + (parseFloat(el.style.marginRight) || 0), pad + gap * Math.max(0, shown.length - 1));
}
const handMid = hr => Math.max(0, handWidth(hr) - hr.clientWidth) / 2;

const hudSideEl = document.getElementById('hud-side');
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

  if (oldDisc) oldDisc.setAttribute('data-old-disc', '1');
}

const handRow = document.getElementById('hand-row');
handRow.style.scrollbarWidth = 'none';
const handPanStyle = document.createElement('style');
handPanStyle.textContent = '#hand-row .card{translate:calc(var(--ci, 0) * var(--bunch, 0px)) 0px}';
document.head.appendChild(handPanStyle);

const deckPile = document.createElement('div');
deckPile.id = 'deck-pile';
deckPile.style.cssText = 'position:fixed;right:16px;bottom:0px;width:150px;height:210px;z-index:5;pointer-events:none;transform:scale(var(--ui, 1)) translateY(26%);transform-origin:bottom right;display:none';
document.body.appendChild(deckPile);
const hudEl = document.getElementById('hud-float') || handRow;
const hudZ = parseInt(getComputedStyle(hudEl).zIndex);
if (!Number.isFinite(hudZ) || hudZ <= 5) hudEl.style.zIndex = '15';
deckPile.style.zIndex = String(Math.max(1, (Number.isFinite(hudZ) && hudZ > 5 ? hudZ : 15) - 1));

const gy = document.createElement('div');
gy.id = 'graveyard-pile';
gy.title = 'Discard Pile (Graveyard)';
gy.style.cssText = 'position:fixed;right:calc(16px + (var(--deck-w, 150px) - 49px) / 2 * var(--ui, 1));bottom:calc((var(--deck-h, 210px) * 0.74 + 62px) * var(--ui, 1));width:49px;height:49px;pointer-events:auto;cursor:pointer;transform:scale(var(--ui, 1));transform-origin:bottom right;display:flex;align-items:center;justify-content:center';
gy.innerHTML = `<img src="assets/graveyard.png" alt="Graveyard" style="width:100%;height:100%;display:block;object-fit:contain;image-rendering:auto;filter:drop-shadow(3px 3px 0 rgba(0,0,0,0.75))" onerror="this.style.display='none'"><span id="u-disc" style="position:absolute;left:50%;top:-38px;transform:translateX(-50%);background:rgba(9,14,26,0.94);border:2px solid var(--bd-hi);padding:2px 9px;color:var(--cyn);font:700 13px 'Quantico',monospace;white-space:nowrap;box-shadow:3px 3px 0 rgba(0,0,0,0.75)">0</span>`;
document.body.appendChild(gy);
gy.style.zIndex = deckPile.style.zIndex;

let lastDeckSig = '';
function renderDeckPile(count) {
  if (!state) { deckPile.style.display = 'none'; return; }
  const sample = handRow.querySelector('.card:not(.empty-slot)');
  const w = sample?.offsetWidth || parseFloat(deckPile.style.width) || 150;
  const h = sample?.offsetHeight || parseFloat(deckPile.style.height) || 210;
  const layers = count <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil(count / 4)));
  const sig = `${count}|${layers}|${w}|${h}`;
  if (sig === lastDeckSig) return;
  lastDeckSig = sig;
  deckPile.style.width = `${w}px`;
  deckPile.style.height = `${h}px`;
  document.documentElement.style.setProperty('--deck-w', `${w}px`);
  document.documentElement.style.setProperty('--deck-h', `${h}px`);
  deckPile.style.display = 'block';
  const badgeTop = -(Math.max(0, layers - 1) * 3 + 38);
  const badge = `<div style="z-index:2;position:absolute;left:50%;top:${badgeTop}px;transform:translateX(-50%);background:rgba(9,14,26,0.94);border:2px solid var(--bd-hi);padding:2px 9px;color:var(--cyn);font:700 13px 'Quantico',monospace;white-space:nowrap;box-shadow:3px 3px 0 rgba(0,0,0,0.75)">${count}</div>`;
  if (layers === 0) {
    deckPile.innerHTML = `${badge}<div style="position:absolute;inset:0;transform:translate(calc(var(--drag-x, 0px) * 0.32), calc(var(--drag-y, 0px) * 0.32)) rotate(calc(var(--lean, 0deg) * 0.25));border:2px dashed var(--bd);background:rgba(9,14,26,0.55);display:flex;align-items:flex-start;justify-content:center;padding-top:26px;color:var(--mut);font:700 13px 'Quantico',monospace">EMPTY</div>`;
    return;
  }
  let html = badge;
  for (let i = layers - 1; i >= 0; i--) {
    const off = i * 3, p = (layers - 1 - i) * 0.24;
    html += `<div style="position:absolute;inset:0;transform-origin:bottom right;transform:translate(calc(${-off}px + var(--drag-x, 0px) * 0.32 / var(--ui, 1) + var(--drag-x, 0px) * ${p.toFixed(2)}),calc(${-off}px + var(--drag-y, 0px) * 0.32 / var(--ui, 1) + var(--drag-y, 0px) * ${p.toFixed(2)})) rotate(calc(var(--lean, 0deg) * ${(0.25 + p * 0.9).toFixed(2)}));background:transparent;pointer-events:none">
      <img data-cardback src="${cardBack}" alt="Deck" style="width:100%;height:100%;display:block;object-fit:contain;image-rendering:pixelated;filter:drop-shadow(3px 3px 0 rgba(0,0,0,0.75))" onerror="this.style.display='none';this.parentElement.style.border='2px solid var(--bd-hi)';this.parentElement.style.background='#0E1424'">
    </div>`;
  }
  deckPile.innerHTML = html;
}
// ---- deck / graveyard gallery ----
const pileModal = document.createElement('div');
pileModal.id = 'pile-modal';
pileModal.style.cssText = 'position:fixed;inset:0;background:rgba(6,10,14,0.84);display:none;align-items:center;justify-content:center;z-index:98';
pileModal.innerHTML = `<div class="mbox" style="width:calc(90vw / var(--ui, 1));max-width:900px"><h2 style="margin:0 0 10px"></h2><div style="display:flex;flex-wrap:wrap;gap:14px;justify-content:center;max-height:calc(68vh / var(--ui, 1));overflow-y:auto;padding:14px"></div><button type="button" class="btn" id="b-pile-close" style="margin-top:12px">Close</button></div>`;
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
handRow.addEventListener('wheel', e => {
  if (handWidth(handRow) <= handRow.clientWidth + 1) return;
  e.preventDefault();
  handRow.scrollLeft += e.deltaX + e.deltaY;
}, { passive: false });
function layoutHand(recentre = false, fromMid = null) {
  const hr = document.getElementById('hand-row'), ps = state.p[state.myId], count = ps.hand.length;
  if (handAnchor.state !== state) handAnchor = { state, count, bias: count / 2 - (ps.hl || 0) };
  if (count < handAnchor.count) handAnchor.bias = count / 2 - (ps.hl || 0);
  handAnchor.count = count;
  const cards = [...hr.children];
  cards.forEach(el => { el.style.marginLeft = el.style.marginRight = ''; });
  if (cards.length && !cards.some(el => el.classList.contains('out'))) {
    const left = (ps.hl || 0) + handAnchor.bias, right = cards.length - left, half = Math.max(left, right);
    cards[0].style.marginLeft = `${(half - left) * 164}px`;
    cards[cards.length - 1].style.marginRight = `${(half - right) * 164}px`;
  }
  if (!cards.some(el => el.classList.contains('out'))) {
    const right = cards.length ? (cards.length - ((ps.hl || 0) + handAnchor.bias)) : 0;
    const availRight = (viewW / uiScale) / 2 - 24;
    const nextPrefLeft = ((right + 1) * 164 - 14) > availRight;
    if (ps.preferLeft !== nextPrefLeft) {
      ps.preferLeft = nextPrefLeft;
      if (state.pvpMode === 'guest') window.NET?.send({ type:'HAND_PREF', left: nextPrefLeft });
    }
  }
  const over = handWidth(hr) > hr.clientWidth + 1;
  hr.style.pointerEvents = over ? 'auto' : 'none';
  hr.style.overflow = over ? '' : 'visible';
  if (recentre && over) hr.scrollLeft = handMid(hr);
  else if (fromMid !== null && over) hr.scrollLeft = handMid(hr) + fromMid;
  glideHand(hr, cards, ps.hand);
}

function recentreHand() {
  if (!state || dragCard) return;
  const ps = state.p[state.myId], hr = document.getElementById('hand-row');
  const bias = ps.hand.length / 2 - (ps.hl || 0);
  const scrolled = Math.abs(hr.scrollLeft - handMid(hr)) > 1;
  if (handAnchor.bias === bias && !scrolled) return;
  handAnchor.bias = bias;
  layoutHand(true);
}

const GLIDE_MS = 240;
let handSpots = [];
function glideHand(hr, els, ids) {
  const now = performance.now();
  const spots = els.map((el, i) => ({ el, id:ids[i], x:el.offsetLeft - hr.scrollLeft })).filter(s => s.id && !s.el.classList.contains('out'));
  const pairs = [];
  for (const s of spots) for (const old of handSpots) if (old.id === s.id) pairs.push({ s, old, d:Math.abs(old.x - s.x) });
  const used = new Set();
  for (const { s, old } of pairs.sort((a, b) => a.d - b.d)) {
    if (used.has(s) || used.has(old)) continue;
    used.add(s); used.add(old);
    const left = Math.max(0, 1 - (now - old.t0) / GLIDE_MS), dx = old.x + old.dx * left ** 3 - s.x;
    if (Math.abs(dx) < 1) continue;
    s.dx = dx;
    s.el.getAnimations().forEach(a => { if (a.id === 'glide') a.cancel(); });
    s.el.animate([{ transform:`translateX(${dx}px)` }, { transform:'translateX(0px)' }],
      { id:'glide', duration:GLIDE_MS, easing:'cubic-bezier(0.33, 1, 0.68, 1)', composite:'add' });
  }
  handSpots = spots.map(s => ({ id:s.id, x:s.x, dx:s.dx || 0, t0:now }));
}

function renderHUD() {
  if (!state) return;
  syncDrag();
  const hr = document.getElementById('hand-row'), sr = document.getElementById('shop-row'), ps = state.p[state.myId];
  const fromMid = hr.scrollLeft - handMid(hr);
  hr.innerHTML = ''; sr.innerHTML = '';
  document.getElementById('u-hc').textContent = ps.hand.length;
  const dc = state.pvpMode === 'guest' ? (ps.drawCount ?? 15) : ps.drawPile.length;
  const ds = state.pvpMode === 'guest' ? (ps.discCount ?? 0) : ps.discardPile.length;
  document.getElementById('u-deck').textContent = dc;
  document.getElementById('u-disc').textContent = ds;
  renderDeckPile(dc);
  document.getElementById('shop-gold').textContent = `(${Math.floor(state.gold[state.myId])}g)`;

  const rCost = getRerollCost(ps);
  const rrBtn = document.getElementById('b-reroll');
  rrBtn.textContent = `Reroll (${rCost}g)`;
  rrBtn.style.opacity = state.gold[state.myId] >= rCost ? '1' : '0.45';

  ps.hand.forEach((id, idx) => {
    const c = data.CARDS[id]; if (!c) return;
    const div = buildCardEl(c, false);
    div.dataset.uid = id;
    div.style.setProperty('--ci', (idx - (ps.hand.length - 1) / 2).toFixed(2));
    div.oncontextmenu = (e) => e.preventDefault();
    div.onmousedown = (e) => {
      if (e.button !== 0 || shopOpen || chestOpen) return;
      dragCard = {
        origIdx: idx, curIdx: idx, id, rot: 0,
        startX: e.clientX, startY: e.clientY, curX: e.clientX, curY: e.clientY,
        started: false, mode: 'reorder', el: div, la: ps.la || 0
      };
    };
    hr.appendChild(div);
  });
  layoutHand(false, fromMid);
  const drawNow = performance.now();
  inFlightDraws = inFlightDraws.filter(f => drawNow < f.expires);
  const hiddenDrawEls = new Set();
  for (const f of inFlightDraws) {
    const cards = [...hr.children];
    const search = f.side === 'left' ? cards : [...cards].reverse();
    const match = search.find(el => el.dataset.uid === f.id && !hiddenDrawEls.has(el));
    if (match) { hiddenDrawEls.add(match); match.style.visibility = 'hidden'; f.el = match; }
  }
  if (dragCard?.started && !dragCard._playing && hr.children[dragCard.curIdx]) (dragCard.el = hr.children[dragCard.curIdx]).classList.add('src');
  if (dragCard?.started && !dragCard._playing) dragCard.el.classList.toggle('out', dragCard.mode === 'play');

  ps.shop.forEach((id, idx) => {
    if (!id || !data.CARDS[id]) {
      const empty = document.createElement('div');
      empty.className = 'card empty-slot';
      empty.textContent = 'SOLD';
      sr.appendChild(empty);
      return;
    }
    const c = data.CARDS[id];
    const cost = shopPrice(data, ps, idx), ok = state.gold[state.myId] >= cost, div = buildCardEl(c, true);
    if (!ok) div.classList.add('dim');
    div.onclick = () => {
      if (state.gold[state.myId] < cost) return;
      sfxUI('buy');
      if (state.pvpMode === 'guest') window.NET.send({ type:'BUY', idx });
      else buyShopCard(data, state, ui, state.myId, idx);
    };
    const slot = document.createElement('div'); slot.className = 'shop-slot';
    const price = document.createElement('span'); price.className = `ccost${ok ? '' : ' dim'}`; price.textContent = `${cost}g`;
    slot.append(div, price);
    sr.appendChild(slot);
  });
}

const held = { x:0, y:0, tx:0, ty:0, lean:0, last:0, raf:0 };
function animateHeld(now) {
  const fl = document.getElementById('drag-card-float');
  if (fl.style.display === 'none') { held.raf = 0; return; }
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ease = still ? 1 : 1 - Math.exp(-Math.min(0.05, (now - held.last) / 1000) * 14);
  held.last = now;
  held.x += (held.tx - held.x) * ease;
  held.y += (held.ty - held.y) * ease;
  const swing = Math.max(-14, Math.min(14, (held.tx - held.x) * 0.16 / uiScale));
  const wiggle = still ? 0 : Math.sin(now / 110) * 2;
  fl.style.left = held.x + 'px';
  fl.style.top = held.y + 'px';
  fl.style.transform = `translate(-50%, -62%) scale(${(1.04 * uiScale).toFixed(4)}) rotate(${held.lean + swing + wiggle}deg)`;
  held.raf = requestAnimationFrame(animateHeld);
}

function showFloatingReorderCard(c, cx, cy) {
  const fl = document.getElementById('drag-card-float');
  if (!held.raf || !fl.dataset.cid) {
    const r = dragCard?.el?.getBoundingClientRect();
    held.x = r ? r.left + r.width / 2 : cx;
    held.y = r ? r.top + r.height * 0.62 : cy;
    fl.style.left = held.x + 'px';
    fl.style.top = held.y + 'px';
  }
  if (!fl.dataset.cid || fl.dataset.cid !== c.id) {
    fl.innerHTML = '';
    fl.className = '';
    const clone = buildCardEl(c, false);
    clone.style.transform = 'none';
    fl.appendChild(clone);
    fl.dataset.cid = c.id;
  }
  fl.style.display = 'block';
  held.tx = cx; held.ty = cy; held.lean = 0;
  if (!held.raf) { held.last = performance.now(); held.raf = requestAnimationFrame(animateHeld); }
}

function tetherCard(c, cx) {
  const hand = document.getElementById('hand-row').getBoundingClientRect();
  const x = Math.max(hand.left, Math.min(hand.right, cx));
  showFloatingReorderCard(c, x, hand.top - 10 * uiScale);
  held.lean = Math.max(-8, Math.min(8, (cx - x) / (12 * uiScale) + (cx - (hand.left + hand.right) / 2) / (60 * uiScale)));
}

function gemPopup(ps) {
  const banked = ps.gemsBanked || 0, gained = banked - (state.banksShown || 0);
  if (gained > 0) { state.banksShown = banked; prismPop(`+${gained} `); }
  const used = Math.floor((ps.gemsUsed || 0) + 0.001), spent = used - (state.gemsShown || 0);
  if (spent < 1 || performance.now() - (state.gemPopAt || 0) < 1000) return;
  state.gemsShown = used; state.gemPopAt = performance.now();
  prismPop(`-${spent} `);
}

// floating number + Prism icon above the draw bar
function prismPop(text) {
  const bar = document.getElementById('draw-bar-wrap').getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'gem-pop';
  el.textContent = text;
  const icon = new Image(); icon.className = 'res-icon'; icon.alt = 'Prisms';
  icon.onerror = () => icon.replaceWith('Prisms');
  icon.src = 'assets/gem.png';
  el.appendChild(icon);
  el.style.left = `${bar.left + bar.width / 2 + (Math.random() - 0.5) * 20 * uiScale}px`;
  el.style.top = `${bar.top - 52 * uiScale}px`;
  el.onanimationend = () => el.remove();
  document.body.appendChild(el);
}

function moveGhost(cx, cy) {
  const g = document.getElementById('ghost'); g.style.left = (cx - 65 * uiScale) + 'px'; g.style.top = (cy - 24 * uiScale) + 'px';
  const r = cvs.getBoundingClientRect();
  g.classList.toggle('map', cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom);
}

function updateCoords(e) {
  const r = cvs.getBoundingClientRect();
  mouse.sx = e.clientX - r.left; mouse.sy = e.clientY - r.top;
  mouse.ix = mouse.sx / cam.zoom + cam.x; mouse.iy = mouse.sy / cam.zoom + cam.y;
  const g = isoToGridH(state, mouse.ix, mouse.iy);
  mouse.wx = g.gx * TILE; mouse.wy = g.gy * TILE; mouse.gx = Math.floor(g.gx); mouse.gy = Math.floor(g.gy);
}

function getBurnTargetBldg() {
  if (!state || mouse.gx < 0 || mouse.gx >= state.cols || mouse.gy < 0 || mouse.gy >= state.rows) return null;
  const b = getBldgAt(state, mouse.gx, mouse.gy);
  return (b && b.owner === state.myId && getStructDef(data, b.cardId)?.cardBurner) ? b : null;
}

// a copy card held over a burner can clone it (default) or be removed there; Space switches
const isCopyCard = c => c?.kind === 'spell' && parseSpellEffects(c).has('copy');

function refreshPlayGhost() {
  if (!dragCard || dragCard.mode !== 'play') return;
  const c = data.CARDS[dragCard.id];
  const g = document.getElementById('ghost');
  const burnB = getBurnTargetBldg();
  if (!burnB) dragCard.remove = false; // every new visit to a burner starts on clone
  if (burnB && isCopyCard(c)) {
    const bName = getStructDef(data, burnB.cardId)?.name || burnB.cardId, col = dragCard.remove ? '#fb923c' : '#67e8f9';
    const main = dragCard.remove ? 'Drop to REMOVE from deck' : `Drop to CLONE ${bName}`;
    const other = dragCard.remove ? 'clone' : 'remove';
    g.innerHTML = `<div style="color:${col}">${c.name || dragCard.id}</div><div style="color:${col};font-size:10px;font-family:var(--px-body)">${main}<br>Space: switch to ${other}</div>`;
    g.style.borderColor = col;
  } else if (burnB) {
    g.innerHTML = `<div style="color:#fb923c">${c?.name || dragCard.id}</div><div style="color:#fdba74;font-size:10px;font-family:var(--px-body)">Drop to REMOVE from deck</div>`;
    g.style.borderColor = '#fb923c';
  } else {
    const isB = c?.kind === 'building';
    const w = isB ? (dragCard.rot ? (c.h || 2) : (c.w || 2)) : 0;
    const h = isB ? (dragCard.rot ? (c.w || 2) : (c.h || 2)) : 0;
    const dims = isB ? ` (${w}×${h}${dragCard.rot ? ' ⇄' : ''})` : '';
    const sub = isB ? 'Space: Flip • Drop on map' : 'Drop on map';
    g.innerHTML = `<div>${c?.name || dragCard.id}${dims}</div><div style="color:var(--mut);font-size:10px;font-family:var(--px-body)">${sub}</div>`;
    g.style.borderColor = '';
  }
}

function rotateHeldBuilding() {
  if (!dragCard || !dragCard.started || dragCard.mode !== 'play') return false;
  const c = data?.CARDS[dragCard.id];
  if (isCopyCard(c) && getBurnTargetBldg()) {
    dragCard.remove = !dragCard.remove;
    sfxUI('order');
    refreshPlayGhost();
    return true;
  }
  if (!c || c.kind !== 'building') return false;
  dragCard.rot = dragCard.rot ? 0 : 1;
  sfxUI('order');
  refreshPlayGhost();
  return true;
}

const REACH = { side:30, up:44, down:18 };
const liftAt = (gx, gy) => isoPos(gx, gy, getHeight(state, Math.floor(gx), Math.floor(gy)));
const spriteH = (key, w, fallback, owner) => { const a = window.ART.spriteAspect?.(key, owner); return a ? w * a : fallback; };

function reachTo(x1, x2, top, bottom, scale) {
  const k = scale / cam.zoom;
  const dx = Math.max(x1 - mouse.ix, 0, mouse.ix - x2) / (REACH.side * k);
  const dy = mouse.iy < top ? (top - mouse.iy) / (REACH.up * k) : Math.max(0, mouse.iy - bottom) / (REACH.down * k);
  const d = Math.hypot(dx, dy);
  return d <= 1 ? d : Infinity;
}

function pickTarget({ unit, chest, bldg, prop } = {}) {
  let best = null;
  const offer = (type, obj, x, y, d, depth) => {
    if (d === Infinity) return;
    const rank = d === 0 ? (type === 'unit' || type === 'chest' ? 0 : 1) : 2;
    if (!best || rank < best.rank || (rank === best.rank && (rank === 2 ? d < best.d : depth > best.depth)))
      best = { type, obj, x, y, d, depth, rank, direct: d === 0 };
  };

  if (unit) for (const u of state.units) {
    const def = data.UNITS[u.unitId]; if (!def || !unit(u)) continue;
    const pt = liftAt(u.x / TILE, u.y / TILE);
    const sz = u.isBoss ? def.sz * 3 : def.sz, r = u.isBoss ? Math.min(26, def.r * 1.6) : def.r;
    const air = u.unitId === 'airship';
    const h = sz * (air ? 0.9 : (sz >= 35 ? 0.68 : 0.58));
    const a = window.ART.spriteAspect?.(def.sprite || u.unitId);
    const half = Math.max(r, a ? h / a / 2 : 0);
    const lift = air ? 7 : 0;
    offer('unit', u, u.x, u.y, reachTo(pt.x - half, pt.x + half, pt.y - Math.max(h, r * 1.5) - lift, pt.y + 4, 1), pt.y);
  }

  if (chest) for (const ch of state.chests) {
    const pt = liftAt(ch.x / TILE, ch.y / TILE);
    offer('chest', ch, ch.x, ch.y, reachTo(pt.x - 14, pt.x + 14, pt.y - 26, pt.y + 6, 1), pt.y);
  }

  if (bldg) {
    const under = getBldgAt(state, mouse.gx, mouse.gy);
    for (const b of state.buildings) {
      if (!bldg(b)) continue;
      const z = getHeight(state, b.gx, b.gy);
      const mid = isoPos(b.gx + b.w / 2, b.gy + b.h / 2, z), front = isoPos(b.gx + b.w, b.gy + b.h, z);
      const w = (b.w + b.h) * (window.ART.ISO_W / 2);
      const h = spriteH(getStructDef(data, b.cardId)?.sprite || b.cardId, w * 1.04, front.y - mid.y + (b.w >= 4 ? 44 : 30), b.owner);
      const d = b === under ? 0 : reachTo(mid.x - w * 0.4, mid.x + w * 0.4, front.y + 2 - h, mid.y, b.owner === state.myId ? 0.4 : 1);
      offer('bldg', b, b.x, b.y, d, front.y);
    }
  }

  if (prop) {
    const under = getPropAt(state, mouse.gx, mouse.gy);
    for (const pr of state.props) {
      const lift = getHeight(state, pr.col, pr.r) * (window.ART.ELEV_PX || 7);
      const mid = pr.iy - lift, front = pr.sy - lift, w = window.ART.ISO_W * 2 * 1.12;
      if (Math.abs(mouse.ix - pr.ix) > 100 || Math.abs(mouse.iy - mid) > 150) continue;
      const h = spriteH(pr.pk, w, 44);
      const d = pr === under ? 0 : reachTo(pr.ix - w * 0.35, pr.ix + w * 0.35, front + 3 - h, mid, 1);
      offer('prop', pr, pr.x, pr.y, d, front);
    }
  }
  return best;
}

function bldgInfoHtml(b) {
  const sDef = data.STRUCTURES[b.cardId], cDef = data.CARDS[b.cardId], sd = sDef || cDef;
  const name = sDef?.name || cDef?.name || b.cardId, desc = cDef?.desc || '';
  const own = b.owner === state.myId ? '<span style="color:var(--blue)">Yours</span>' : (state.coop && b.owner < 3 ? '<span style="color:#a78bfa">Partner</span>' : '<span style="color:var(--red)">Enemy</span>');
  const ohStr = b.oh > 0 ? ` <span style="color:var(--cyn)">(+${Math.ceil(b.oh)} SHD)</span>` : '';
  let extra = '';
  if (b.cardId === 'crystal') extra += '<br><span style="color:var(--cyn)">Keep at least 1 Crystal alive!</span>';
  if (sd?.veinHalf || b.cardId === 'mine') extra += mineOnVein(state, b) ? '<br><span style="color:var(--gold)">On Vein (100% yield)</span>' : '<br><span style="color:var(--mut)">Off Vein (50% yield)</span>';
  if (sd?.cardBurner && b.owner === state.myId) extra += '<br><span style="color:#fb923c">Drop a card here to remove it from your deck.</span>';
  if (sd?.buffCard) {
    const raw = String(sd.buffCard).trim();
    const targetName = raw === '*'
      ? 'All Spells'
      : raw.split(/[+|]/).map(s => s.trim()).filter(Boolean).map(id => data.CARDS[id]?.name || id).join(', ');
    const parts = [];
    if (sd.buffCardDmg > 0) parts.push(`+${sd.buffCardDmg} DMG`);
    if (sd.buffCardRad > 0) parts.push(`+${sd.buffCardRad} AoE`);
    if (parts.length) extra += `<br><span style="color:var(--grn)">Buffs ${targetName}: ${parts.join(', ')}</span>`;
  }
  if (sd?.buffUnits?.length && sd.buffUnitPct) {
    const names = sd.buffUnits.map(id => data.UNIT_NAMES[id] || id).join(', ');
    const tot = Math.round((getUnitTotemMult(data, state, b.owner, sd.buffUnits[0]) - 1) * 1000) / 10;
    extra += `<br><span style="color:var(--grn)">Buffs ${names}: +${sd.buffUnitPct}% ATK &amp; HP (stacks${tot > 0 ? `, Total +${tot}%` : ''})</span>`;
  }
  if (sd?.spawnCard && sd.cardInterval > 0) {
    const rem = Math.max(0, sd.cardInterval - (b.cardTimer || 0)).toFixed(1);
    const spName = data.CARDS[sd.spawnCard]?.name || sd.spawnCard;
    extra += `<br><span style="color:var(--cyn)">Spawns ${sd.cardCount > 1 ? `${sd.cardCount}× ` : ''}${spName} every ${sd.cardInterval}s (${rem}s)</span>`;
  }
  let atk = '';
  if (sDef?.range > 0) {
    // same damage and cooldown the simulation fires with, including neighbor and attack speed bonuses
    const boost = b.owner === 3 ? 1 : 1 + adjBldgs(state, b, o => (getStructDef(data, o.cardId)?.adjDmg || 0) > 0).reduce((t, f) => t + getStructDef(data, f.cardId).adjDmg, 0);
    const dmg = (sDef.dmg || 15) * boost, every = (sDef.cd || 1) / (state.bonuses[b.owner]?.atkSpd || 1);
    atk = `<br>DMG: <b>${Math.round(dmg)}</b> / <b>${+every.toFixed(2)}s</b>`;
    if (sDef.splash > 0) atk += ` • Cleave <b>${Math.round(dmg * (sDef.splashDmg == null ? 1 : sDef.splashDmg / (sDef.dmg || 15)))}</b>`;
  }
  return `<b>${name}</b> — ${own}<br>HP: ${Math.ceil(b.hp)}/${b.maxHp}${ohStr}` + atk + (desc ? `<br><span style="color:#d0e0da">${desc}</span>` : '') + extra;
}

function closeBldgPanel() {
  selectedBldgId = rangeBldgId = null;
  const panel = document.getElementById('bldg-panel');
  if (panel) panel.style.display = 'none';
}

function positionBldgPanel(b) {
  const panel = document.getElementById('bldg-panel');
  if (!panel || panel.style.display === 'none') return;
  const r = cvs.getBoundingClientRect();
  const pt = isoPos(b.gx + b.w / 2, b.gy + b.h / 2, getHeight(state, b.gx, b.gy));
  const sx = r.left + (pt.x - cam.x) * cam.zoom;
  const sy = r.top + (pt.y - cam.y) * cam.zoom;
  const pr = panel.getBoundingClientRect();
  const pw = pr.width || 220 * uiScale, ph = pr.height || 110 * uiScale;
  panel.style.left = Math.max(8, Math.min(window.innerWidth - pw - 8, Math.round(sx + 24 * uiScale))) + 'px';
  panel.style.top = Math.max(8, Math.min(window.innerHeight - ph - 8, Math.round(sy - ph * 0.5))) + 'px';
}

function openBldgPanel(bldgId) {
  if (!state) return;
  const b = state.buildings.find(x => x.id === bldgId);
  if (!b) { closeBldgPanel(); return; }
  selectedBldgId = b.id;
  const panel = document.getElementById('bldg-panel');
  panel.innerHTML = `<div id="bldg-panel-body"></div>` +
    ((b.owner === state.myId && b.cardId !== 'crystal') ? `<button class="btn" id="b-demolish">Demolish</button>` : '');
  document.getElementById('bldg-panel-body').innerHTML = bldgInfoHtml(b);
  const demBtn = document.getElementById('b-demolish');
  if (demBtn) {
    demBtn.onclick = () => {
      const targetId = selectedBldgId;
      closeBldgPanel();
      if (!state || !targetId) return;
      if (state.pvpMode === 'guest') {
        window.NET.send({ type:'DEMOLISH', id: targetId });
        sfxUI('order');
      } else {
        demolishBuilding(data, state, ui, state.myId, targetId);
      }
    };
  }
  panel.style.display = 'block';
  document.getElementById('tip').style.display = 'none';
  positionBldgPanel(b);
}

function refreshBldgPanel() {
  if (selectedBldgId === null || !state) return;
  const b = state.buildings.find(x => x.id === selectedBldgId);
  if (!b) { closeBldgPanel(); return; }
  const body = document.getElementById('bldg-panel-body');
  if (body) body.innerHTML = bldgInfoHtml(b);
  positionBldgPanel(b);
}

function cardStatsHtml(c) {
  const sd = c.kind === 'building' ? getStructDef(data, c.structure || c.id) : null;
  const ud = c.kind === 'unit' ? data.UNITS[c.unit] : null;
  if (c.kind === 'spell') {
    const gains = Object.entries(c.gain || {}).map(([k, v]) => `<span style="color:${RES_INFO[k][1]}">${v > 0 ? '+' : ''}${v} ${RES_INFO[k][0]}</span>`).join(', ');
    return `<b>${c.name}</b>${gains ? `<div>Gives ${gains}</div>` : ''}`;
  }
  if (!sd && !ud) return '';
  const rows = [];
  const add = (label, value) => rows.push(`<tr><td style="color:var(--mut);padding-right:10px">${label}</td><td><b>${value}</b></td></tr>`);
  const addRes = (res, v) => rows.push(`<tr><td style="color:${RES_INFO[res][1]};padding-right:10px">${RES_INFO[res][0]}</td><td><b>${v > 0 ? '+' : ''}${v}/s</b></td></tr>`);
  if (ud) {
    add('HP', ud.hp); add('DMG', `${ud.dmg}/${ud.cd}s`); add('Armor', ud.armor); add('Spd', ud.spd);
    if (ud.splash > 0) add('Cleave', ud.splashDmg ?? ud.dmg);
    if (ud.ap) add('Armor Piercing', '✓');
    if (ud.rally > 0) add('Rally', '+15 SHD, +15% Spd');
    for (const [res, v] of Object.entries(ud.gain)) addRes(res, v);
    for (const [res, v] of Object.entries(ud.summonGain)) add('On summon', `<span style="color:${RES_INFO[res][1]}">${v > 0 ? '+' : ''}${v} ${RES_INFO[res][0]}</span>`);
  } else {
    add('HP', sd.hp); add('Size', `${sd.w}×${sd.h}`);
    if (sd.range > 0) add('DMG', `${sd.dmg || 15}/${sd.cd || 1}s`);
    if (sd.range > 0 && sd.splash > 0) add('Cleave', sd.splashDmg ?? (sd.dmg || 15));
    if (sd.buffUnits?.length && sd.buffUnitPct) {
      const names = sd.buffUnits.map(id => data.UNIT_NAMES[id] || id).join(', ');
      add('Aura', `+${sd.buffUnitPct}% ATK/HP (${names})`);
    }
    for (const res of ['gold', 'wheat', 'stone', 'lumber', 'food', 'gem', 'faith', 'steel', 'fireshard', 'iceshard', 'lightningshard', 'watershard']) {
      const v = sd[res === 'gold' ? 'income' : `${res}Income`];
      if (v > 0) addRes(res, v);
    }
  }
  return `<b>${c.name}</b><table style="border-collapse:collapse;margin-top:3px">${rows.join('')}</table>`;
}

function bldgRatesHtml(b) {
  const c = getStructDef(data, b.cardId); if (!c) return '';
  const r = bldgRates(data, state, b, c);
  const rows = [
    ['gold', r.gBase * (state.bonuses[b.owner]?.gold || 1)], ['wheat', r.wBase], ['stone', r.sBase], ['lumber', r.lbBase],
    ['food', r.fBase], ['gem', r.mBase], ['faith', r.faBase], ['steel', r.slBase],
    ...Object.entries(r.shRate).map(([t, v]) => [`${t}shard`, v])
  ].filter(([, v]) => v > 0).map(([k, v]) => `<tr><td style="color:${RES_INFO[k][1]};padding-right:10px">${RES_INFO[k][0]}</td><td><b>+${+v.toFixed(2)}/s</b></td></tr>`);
  return rows.length ? `<table style="border-collapse:collapse;margin-top:3px">${rows.join('')}</table>` : '';
}

let pendingTip = null, tipRaf = 0;
function scheduleTooltip(e) {
  if (!state || dragCard || mouse.dragging || rallyDrag?.active || rightDrag?.moved || chestOpen) {
    pendingTip = null;
    if (tipRaf) { cancelAnimationFrame(tipRaf); tipRaf = 0; }
    hoveredFriendly = false; showUnitHoverHint = false;
    document.getElementById('tip').style.display = 'none';
    return;
  }
  pendingTip = { clientX: e.clientX, clientY: e.clientY, target: e.target };
  if (!tipRaf) {
    tipRaf = requestAnimationFrame(() => {
      tipRaf = 0;
      if (pendingTip) { const ev = pendingTip; pendingTip = null; showTooltip(ev); }
    });
  }
}

function showTooltip(e) {
  const tip = document.getElementById('tip');
  const cardEl = e.target?.closest?.('#hand-row .card, #shop-row .card');
  const card = cardEl && data.CARDS[cardEl.dataset.cid];
  const html = card && !dragCard ? cardStatsHtml(card) : '';
  if (html) {
    hoveredFriendly = false; showUnitHoverHint = false;
    tip.innerHTML = tipIcons(data, state, cardEl.dataset.uid) + html;
    tip.style.display = 'block';
    const r = cardEl.getBoundingClientRect(), tr = tip.getBoundingClientRect();
    const above = r.top - tr.height - 14 * uiScale;
    const top = above >= 8 ? above : Math.min(r.bottom + 8 * uiScale, window.innerHeight - tr.height - 8);
    tip.style.left = Math.max(8, Math.min(window.innerWidth - tr.width - 8, r.left + r.width / 2 - tr.width / 2)) + 'px';
    tip.style.top = Math.max(8, top) + 'px';
    return;
  }
  const pill = e.target?.closest?.('#topbar [data-tip], #topbar [data-res-key]');
  if (pill && !dragCard && !shopOpen && !chestOpen) {
    hoveredFriendly = false; showUnitHoverHint = false;
    hoveredPill = pill;
    if (pill.dataset.resKey) completeTutStep(4);
    tip.style.display = 'block';
    tip.innerHTML = pillTooltipHtml(pill);
    const tr = tip.getBoundingClientRect();
    tip.style.left = Math.min(window.innerWidth - tr.width - 8, Math.max(8, e.clientX + 10 * uiScale)) + 'px';
    tip.style.top = Math.min(window.innerHeight - tr.height - 8, e.clientY + 18 * uiScale) + 'px';
    return;
  }
  hoveredPill = null;
  if (!state || e.target !== cvs || dragCard || mouse.dragging || rightDrag?.moved || shopOpen || chestOpen) {
    hoveredFriendly = false; showUnitHoverHint = false;
    tip.style.display = 'none';
    return;
  }

  const placeTip = (html) => {
    tip.style.display = 'block';
    tip.innerHTML = html;
    const tr = tip.getBoundingClientRect();
    const upsEl = tip.querySelector('.tip-ups');
    const upsH = upsEl ? upsEl.getBoundingClientRect().height : 0;
    const minTop = tr.height + 16 <= window.innerHeight ? 8 : 8 - upsH;
    tip.style.left = Math.max(8, Math.min(window.innerWidth - tr.width - 8, e.clientX + 12 * uiScale)) + 'px';
    tip.style.top = Math.max(minTop, Math.min(window.innerHeight - tr.height - 8, e.clientY - 10 * uiScale - upsH)) + 'px';
  };

  const hit = pickTarget({ unit: () => true, chest: true, bldg: () => true, prop: true });
  const hovU = hit?.type === 'unit' ? hit.obj : null;
  if (hovU) {
    if (hovU.owner === state.myId) {
      if (!hoveredFriendly) {
        hoveredFriendly = true;
        showUnitHoverHint = tipsEnabled && unitHoverHintCount < 5;
        if (showUnitHoverHint) unitHoverHintCount++;
      }
    } else {
      hoveredFriendly = false; showUnitHoverHint = false;
    }
    const def = unitDef(data, hovU), bns = state.bonuses[hovU.owner] || { dmg:1, move:1 };
    const own = hovU.isWave ? '<span style="color:var(--red)">Wave Mob</span>' : (hovU.owner === 3 ? '<span style="color:var(--gold)">Neutral</span>' : (hovU.owner === state.myId ? '<span style="color:var(--blue)">Yours</span>' : (state.coop && hovU.owner < 3 ? '<span style="color:#a78bfa">Partner</span>' : '<span style="color:var(--red)">Enemy</span>')));
    const faithMult = (hovU.owner === 1 || hovU.owner === 2) ? (1 + Math.max(0, state.faith?.[hovU.owner] || 0) * FAITH_DMG_PER) : 1;
    const tMult = getUnitTotemMult(data, state, hovU.owner, hovU.unitId);
    const dmg = Math.round((hovU.dmg ?? def.dmg) * bns.dmg * faithMult * tMult * (hovU.bannerTimer > 0 ? 1.45 : 1));
    const arm = hovU.armor ?? def.armor;
    const spd = hovU.slowTimer > 0 ? 0 : Math.round(def.spd * bns.move * (hovU.inWater ? 0.5 : (hovU.onRoad ? 1.12 : 1)) * (hovU.bannerTimer > 0 ? 1.5 : 1) * (hovU.rallyTimer > 0 ? 1.15 : 1));
    const atkEvery = def.cd ? +(def.cd / ((hovU.bannerTimer > 0 ? 1.5 : 1) * (bns.atkSpd || 1))).toFixed(2) : null;
    const tags = [];
    if ((hovU.owner === 1 || hovU.owner === 2) && def.gain && typeof def.gain === 'object') for (const [res, base] of Object.entries(def.gain)) {
      if (!RES_INFO[res]) continue;
      const v = +(base * unitGainMult(state, hovU.owner, res)).toFixed(2);
      tags.push(`<span style="color:${RES_INFO[res][1]}">${v > 0 ? '+' : ''}${v} ${RES_INFO[res][0]}/s</span>`);
    }
    if (def.lifelink > 0) tags.push(`<span style="color:var(--red)">Lifelink ${def.lifelink}%</span>`);
    const alts = def._alts || (def.altDmg > 0 ? [{ dmg: def.altDmg, cd: def.altCd }] : []);
    if (alts.length) {
      const grouped = new Map();
      for (const a of alts) if (a.dmg > 0) {
        const lbl = `${Math.round(a.dmg)}/${+(Math.max(0.15, a.cd || 2.5) / ((hovU.bannerTimer > 0 ? 1.5 : 1) * (bns.atkSpd || 1))).toFixed(2)}s`;
        grouped.set(lbl, (grouped.get(lbl) || 0) + 1);
      }
      for (const [lbl, cnt] of grouped) tags.push(`<span style="color:var(--cyn)">${cnt > 1 ? `${cnt}× ` : ''}Bonus Shot ${lbl}</span>`);
    }
    if (faithMult > 1) tags.push(`<span style="color:var(--gold)">Faith +${Math.round((faithMult - 1) * 100)}% DMG</span>`);
    if (tMult > 1) tags.push(`<span style="color:#a3e635">Totem +${Math.round((tMult - 1) * 1000) / 10}% ATK/HP</span>`);
    if (hovU.isBoss) tags.push('<span style="color:var(--gold)">★ 3× Boss</span>');
    if (def.ap) tags.push('Armor Piercing'); if (def.splash > 0) tags.push(`Cleave ${Math.round(dmg * (def.splashDmg == null ? 1 : def.splashDmg / (def.dmg || 15)))}`);
    if ((def.thorns || 0) > 0) tags.push(`Thorns ${Math.round(def.thorns)}%`);
    if ((def.knockback || 0) > 0) tags.push(`Knockback ${Math.round(def.knockback)}`);
    if ((def.critChance ?? 10) > 0) tags.push(`<span style="color:var(--gold)">Crit ${Math.round(def.critChance ?? 10)}% (+${Math.round(def.critDmg ?? 50)}%)</span>`);
    if ((def.auraHeal || 0) > 0) tags.push(`<span style="color:var(--grn)">Medic +${Math.round(def.auraHeal)}/s</span>`);
    if (def.soulbound) tags.push('<span style="color:var(--cyn)">Soulbound</span>');
    if (def.empowergems > 0 || def.empowergems === true) tags.push(`<span style="color:var(--cyn)">Empower Gems +${def.empowergems === true ? 20 : Math.round(def.empowergems)}</span>`);
    if (def.empowerarrows > 0 || def.empowerarrows === true) tags.push(`<span style="color:var(--grn)">Empower Arrows +${def.empowerarrows === true ? 20 : Math.round(def.empowerarrows)}</span>`);
    if (def.flying) tags.push('<span style="color:var(--cyn)">Flying</span>');
    if (hovU.unitId === 'blacksmith' || String(hovU.unitId).replace(/[_\s-]/g, '').toLowerCase() === 'dwarfknight') tags.push('<span style="color:var(--gold)">Repairs & +50 SHD</span>');
    if (hovU.order?.type === 'patrol') tags.push('<span style="color:var(--cyn)">Patrolling (+25 SHD)</span>');
    if (!def.flying && getHeight(state, Math.floor(hovU.x / TILE), Math.floor(hovU.y / TILE)) > 2) tags.push('<span style="color:var(--gold)">High Ground (+10% DMG/lvl)</span>');
    if (hovU.bannerTimer > 0) tags.push('<span style="color:var(--gold)">Banner!</span>');
    if (hovU.rallyTimer > 0) tags.push('<span style="color:var(--gold)">Rallied +15% Spd</span>');
    if (hovU.charmTimer > 0) tags.push('<span style="color:var(--pur)">Charmed</span>');
    if (hovU.burnTimer > 0) tags.push('<span style="color:#fb923c">Burning</span>');
    if (hovU.slowTimer > 0) tags.push('<span style="color:var(--cyn)">Frozen Solid</span>');
    if (hovU.inWater) tags.push('<span style="color:var(--cyn)">Water (-50% Spd • Puts out Fire • Conducts Lightning)</span>');
    else if (hovU.onRoad) tags.push('<span style="color:#d6b37c">Road +12% Spd</span>');
    const ohStr = hovU.oh > 0 ? ` <span style="color:var(--cyn)">(+${Math.ceil(hovU.oh)} SHD)</span>` : '';
    const controlHint = (hovU.owner === state.myId && showUnitHoverHint)
      ? `<div style="margin-top:6px;padding-top:5px;border-top:1px solid var(--bd);color:var(--cyn);font-size:11px">Select units and click to direct them. Click and drag over an area to select multiple.</div>`
      : '';

    placeTip(unitUpsTip(data, hovU) + `<b>${hovU.isBoss ? '★ ' : ''}${data.UNIT_NAMES[hovU.unitId] || hovU.unitId}</b> — ${own}<br>HP: <b>${Math.ceil(hovU.hp)}/${hovU.maxHp}</b>${ohStr} • DMG: <b>${dmg}</b>${atkEvery ? ` / <b>${atkEvery}s</b>` : ''}<br>Armor: <b>${arm}</b> • Spd: <b>${spd}</b>` + (tags.length ? `<br><span style="font-size:11px">${tags.join(' • ')}</span>` : '') + controlHint);
    return;
  }
  hoveredFriendly = false; showUnitHoverHint = false;

  const hovChest = hit?.type === 'chest';
  if (hovChest) {
    placeTip(`<b>Treasure Chest</b><br><span style="color:var(--gold)">Have a unit touch to claim.</span>`);
    return;
  }

  const mt = hit?.direct ? null : getTowerAt(state, mouse.gx, mouse.gy);
  if (mt) {
    const me = state.myId === 1 ? mt.p1 : mt.p2, op = state.myId === 1 ? mt.p2 : mt.p1;
    const st = (me && op) ? '<span style="color:var(--pur)">Both Active</span>' : (me ? '<span style="color:var(--blue)">You Active</span>' : (op ? '<span style="color:var(--red)">Enemy Active</span>' : '<span style="color:var(--gold)">Neutral</span>'));
    placeTip(`<b>${mt.name}</b> (${st})<br><span style="color:var(--cyn)">${mt.desc}</span><br><span style="color:var(--mut);font-size:11px">Place a structure in a monument's zone of influence to gain a buff.</span>`);
    return;
  }

  const b = hit?.type === 'bldg' ? hit.obj : null;
  if (b) {
    if (b.id === selectedBldgId) { tip.style.display = 'none'; return; }
    placeTip(bldgInfoHtml(b) + bldgRatesHtml(b));
    return;
  }

  const pr = hit?.type === 'prop' ? hit.obj : null;
  if (pr) {
    const pd = PROP_DEFS[pr.pk] || { name:'Terrain Prop' };
    const yStr = pr.lumber > 0 ? `<span style="color:#a3e635">+${pr.lumber} Lumber</span>` : `<span style="color:#cbd5e1">+${pr.stone} Stone</span>`;
    placeTip(`<b>${pd.name}</b> — <span style="color:var(--gold)">Destructible</span><br>HP: <b>${Math.ceil(pr.hp)}/${pr.maxHp}</b>${pr.armor ? ` • Armor: <b>${pr.armor}</b>` : ''}<br>Yield: ${yStr}<br><span style="color:var(--mut);font-size:11px">Select units &amp; left-click to harvest.</span>`);
    return;
  }

  if (mouse.gx >= 0 && mouse.gx < state.cols && mouse.gy >= 0 && mouse.gy < state.rows && isVein(state, mouse.gx, mouse.gy)) {
    placeTip(`<b>Gold Vein</b><br><span style="color:var(--gold)">Place a Mine here for 100% Gold yield (50% off-vein).</span>`);
    return;
  }

  tip.style.display = 'none';
}

function sendRally(spawnerId, point) {
  if (state.pvpMode === 'guest') {
    window.NET.send({ type:'RALLY', id: spawnerId, point });
    setRallyPoint(data, state, state.myId, spawnerId, point); // show it before the next snapshot
  } else setRallyPoint(data, state, state.myId, spawnerId, point);
  if (point) rallyFlash.set(spawnerId, performance.now()); else rallyFlash.delete(spawnerId);
  sfxUI('order');
}

function dropRally(spawnerId) {
  const hit = pickTarget({ bldg: b => b.owner === state.myId, prop: true });
  const target = hit?.type === 'bldg' ? hit.obj : null;
  if (target?.id === spawnerId) return; // dragged back onto its own building: cancel
  // dropping on a tree or rock's sprite means that tree or rock, not the ground hidden behind it
  const at = hit?.type === 'prop' && hit.direct ? hit.obj : { x: mouse.wx, y: mouse.wy };
  sendRally(spawnerId, target ? { x: target.x, y: target.y, bldgId: target.id } : { x: Math.round(at.x), y: Math.round(at.y), bldgId: null });
}

const isMySpawner = b => b.owner === state.myId && isTroopSpawner(data, b);

// Returns true when the left-click was used up by a rally point action
function handleRallyClick() {
  // clicking a rally hexagon that is on screen clears it
  const onHex = state.buildings.filter(b => {
    const rp = b.owner === state.myId && b.rallyPoint;
    if (!rp || !(b.id === rallyAtPress || performance.now() - (rallyFlash.get(b.id) ?? -Infinity) < 1500)) return false;
    const pt = liftAt(rp.x / TILE, rp.y / TILE);
    return Math.hypot(mouse.ix - pt.x, mouse.iy - pt.y) <= 9;
  });
  if (onHex.length) {
    for (const b of onHex) sendRally(b.id, null);
    lastSpawnerClick = { id:null, t:0 };
    return true;
  }

  // double-click on a spawner clears its rally point and never sets one
  const hit = pickTarget({ bldg: isMySpawner })?.obj, now = performance.now();
  const double = hit && lastSpawnerClick.id === hit.id && now - lastSpawnerClick.t <= DOUBLE_CLICK_MS;
  lastSpawnerClick = { id: double ? null : (hit?.id ?? null), t: now };
  if (double) {
    if (hit.rallyPoint) sendRally(hit.id, null);
    return true;
  }
  return false;
}

window.addEventListener('pointerdown', e => {
  pendingTip = null;
  if (tipRaf) { cancelAnimationFrame(tipRaf); tipRaf = 0; }
  hoveredFriendly = false; showUnitHoverHint = false;
  document.getElementById('tip').style.display = 'none';
  rallyAtPress = selectedBldgId ?? rangeBldgId;
  if (!e.target.closest?.('#bldg-panel')) closeBldgPanel();
}, true);

cvs.addEventListener('wheel', e => {
  if (!state) return;
  e.preventDefault(); updateCoords(e);
  const ixB = mouse.ix, iyB = mouse.iy;
  cam.zoom = Math.max(1.3 * baseScale, Math.min(3.8 * baseScale, cam.zoom * (e.deltaY < 0 ? 1.12 : 0.89)));
  cam.x = ixB - mouse.sx / cam.zoom; cam.y = iyB - mouse.sy / cam.zoom; clampCam();
  if (tutStep === 2 && !tutDoneAt) {
    tutZoom = Math.min(1, tutZoom + 0.35);
    renderTut();
    if (tutZoom >= 1) completeTutStep(2);
  }
}, { passive: false });

window.addEventListener('mousemove', e => {
  if (!state) return;
  if (rightDrag) {
    const dx = e.clientX - rightDrag.mx, dy = e.clientY - rightDrag.my;
    if (Math.hypot(dx, dy) > 5) rightDrag.moved = true;
    if (rightDrag.moved) {
      recentreHand();
      if (tutStep === 1 && !tutDoneAt) {
        tutPan = Math.min(1, tutPan + Math.hypot(dx - (rightDrag._lx ?? 0), dy - (rightDrag._ly ?? 0)) / 140);
        rightDrag._lx = dx; rightDrag._ly = dy;
        renderTut();
        if (tutPan >= 1) completeTutStep(1);
      }
    }
    cam.x = rightDrag.cx - dx / cam.zoom; cam.y = rightDrag.cy - dy / cam.zoom; clampCam();
  }
  updateCoords(e);
  if (dragCard) {
    syncDrag();
    dragCard.curX = e.clientX; dragCard.curY = e.clientY;
    if (!dragCard.started && Math.hypot(e.clientX - dragCard.startX, e.clientY - dragCard.startY) >= 6) {
      dragCard.started = true;
      dragCard.el.classList.add('src');
    }
    if (dragCard.started) {
      const hr = document.getElementById('hand-row'), hrRect = hr.getBoundingClientRect();
      const inHandZone = e.clientY >= hrRect.top - 24 * uiScale && e.clientX >= hrRect.left - 45 * uiScale && e.clientX <= hrRect.right + 45 * uiScale;
      const c = data.CARDS[dragCard.id];
      if (inHandZone) {
        dragCard.mode = 'reorder';
        if (dragCard.el.classList.contains('out')) { dragCard.el.classList.remove('out'); layoutHand(); }
        const g = document.getElementById('ghost'); g.style.display = 'none'; g.style.borderColor = '';
        if (c) showFloatingReorderCard(c, e.clientX, e.clientY);

        const cards = [...hr.children];
        let targetIdx = dragCard.curIdx;
        for (let i = 0; i < cards.length; i++) {
          const el = cards[i], er = el.getBoundingClientRect(), mid = er.left + er.width / 2;
          if (i < dragCard.curIdx && e.clientX < mid) { targetIdx = i; break; }
          if (i > dragCard.curIdx && e.clientX > mid) targetIdx = i;
        }
        if (targetIdx !== dragCard.curIdx) {
          reorderHandCard(state, state.myId, dragCard.curIdx, targetIdx);
          const refNode = cards[targetIdx];
          if (targetIdx < dragCard.curIdx) hr.insertBefore(dragCard.el, refNode);
          else hr.insertBefore(dragCard.el, refNode.nextSibling);
          dragCard.curIdx = targetIdx;
          layoutHand();
        }
      } else {
        dragCard.mode = 'play';
        if (c?.kind === 'building' && !dragCard._rotHinted) {
          dragCard._rotHinted = true;
          if (tipsEnabled && rotateHintCount < 25) {
            rotateHintCount++;
            dragCard.showRotateHint = true;
          }
        }
        if (c) tetherCard(c, e.clientX);
        if (!dragCard.el.classList.contains('out')) { dragCard.el.classList.add('out'); layoutHand(); }
        refreshPlayGhost();
        document.getElementById('ghost').style.display = 'block';
        moveGhost(e.clientX, e.clientY);
      }
    }
  }
  if (rallyDrag && !rallyDrag.active && Math.hypot(e.clientX - rallyDrag.x, e.clientY - rallyDrag.y) > 8) rallyDrag.active = true;
  if (!rallyDrag && mouse.down && mouse.dragStart && Math.hypot(mouse.ix - mouse.dragStart.ix, mouse.iy - mouse.dragStart.iy) > 6 / cam.zoom) mouse.dragging = true;
  scheduleTooltip(e);
});

cvs.addEventListener('mousedown', e => {
  if (!state || shopOpen || (!state.pvpMode && chestOpen)) return;
  updateCoords(e);
  if (e.button === 2) { rightDrag = { mx:e.clientX, my:e.clientY, cx:cam.x, cy:cam.y, moved:false }; return; }
  if (e.button === 0 && !dragCard) {
    mouse.down = true; mouse.dragStart = { ix:mouse.ix, iy:mouse.iy }; mouse.dragging = false;
    const hit = pickTarget({ bldg: isMySpawner });
    rallyDrag = hit?.direct ? { id: hit.obj.id, x: e.clientX, y: e.clientY, active: false } : null;
  }
});

window.addEventListener('mouseup', e => {
  if (!state) return;
  if (e.button === 2 && rallyDrag?.active && !rightDrag?.moved) { // a right-click cancels, a right-drag only pans
    rallyDrag = null; rightDrag = null; mouse.down = false; mouse.dragStart = null;
    return;
  }
  if (e.button === 2 && rightDrag) { if (!rightDrag.moved && !dragCard) {
      state.selectedUnits.clear();
      if (e.target === cvs) { updateCoords(e); const b = pickTarget({ bldg: () => true })?.obj; if (b) openBldgPanel(b.id); }
    }
    rightDrag = null; return; }
  if (dragCard && e.button === 0) {
    syncDrag();
    const g = document.getElementById('ghost'); g.style.display = 'none'; g.style.borderColor = '';
    const fl = document.getElementById('drag-card-float');
    fl.style.display = 'none'; delete fl.dataset.cid;

    if (!dragCard.started) {
      dragCard = null; renderHUD(); return;
    }

    const onHud = e.target.closest && e.target.closest('#hud-float, #topbar'), r = cvs.getBoundingClientRect();
    const onMap = !onHud && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (dragCard.mode === 'play' && onMap) {
      updateCoords(e);
      const c = data.CARDS[dragCard.id];
      // a copy card clones the burner unless it was switched to remove
      const burnB = isCopyCard(c) && !dragCard.remove ? null : getBurnTargetBldg();
      if (burnB) {
        if (state.pvpMode === 'guest') {
          if (dragCard.curIdx !== dragCard.origIdx) window.NET.send({ type:'REORDER', from: dragCard.origIdx, to: dragCard.curIdx, id: dragCard.id });
          window.NET.send({ type:'BURN_CARD', idx: dragCard.curIdx, id: dragCard.id, bldgId: burnB.id });
          removeFromHand(state.p[state.myId], dragCard.curIdx);
          sfxAt(state, 'destroy', burnB.x, burnB.y, false);
        } else {
          burnCardAtBldg(data, state, ui, 1, dragCard.curIdx, burnB.id);
        }
      } else if (c && state.pvpMode === 'guest') {
        const sId = c.structure || dragCard.id, sc = getStructDef(data, sId) || c, rot = dragCard.rot ? 1 : 0;
        const bw = (rot ? sc.h : sc.w) || 2, bh = (rot ? sc.w : sc.h) || 2;
        const gx = Math.floor(mouse.wx / TILE - (bw - 1) / 2), gy = Math.floor(mouse.wy / TILE - (bh - 1) / 2);
        const ok = c.kind === 'building' ? canPlace(data, state, state.myId, sId, gx, gy, rot).ok : (c.kind !== 'unit' || !!data.UNITS[c.unit]?.flying || !!findOpenSpot(state, mouse.wx, mouse.wy));
        if (ok) {
          if (dragCard.curIdx !== dragCard.origIdx) window.NET.send({ type:'REORDER', from: dragCard.origIdx, to: dragCard.curIdx, id: dragCard.id });
          window.NET.send({ type:'DEPLOY', idx:dragCard.curIdx, id:dragCard.id, gx, gy, rot, wx:Math.round(mouse.wx), wy:Math.round(mouse.wy) });
          removeFromHand(state.p[state.myId], dragCard.curIdx);
          completeTutStep(0);
        } else if (dragCard.curIdx !== dragCard.origIdx) {
          reorderHandCard(state, state.myId, dragCard.curIdx, dragCard.origIdx);
        }
      } else if (c) {
        dragCard._playing = true;
        const okPlay = playHandCard(data, state, ui, 1, dragCard.curIdx, mouse.wx, mouse.wy, null, null, dragCard.rot ? 1 : 0);
        dragCard._playing = false;
        if (okPlay) {
          completeTutStep(0);
        } else if (dragCard.curIdx !== dragCard.origIdx) {
          reorderHandCard(state, state.myId, dragCard.curIdx, dragCard.origIdx);
        }
      }
    } else if (dragCard.mode === 'reorder') {
      if (dragCard.curIdx !== dragCard.origIdx) {
        if (state.pvpMode === 'guest') window.NET.send({ type:'REORDER', from: dragCard.origIdx, to: dragCard.curIdx, id: dragCard.id });
        sfxUI('draw');
      }
    } else if (dragCard.curIdx !== dragCard.origIdx) {
      reorderHandCard(state, state.myId, dragCard.curIdx, dragCard.origIdx);
    }
    dragCard = null; renderHUD(); return;
  }

  if (e.button === 0 && mouse.down) {
    const held = rallyDrag;
    rallyDrag = null;
    if (held?.active) {
      if (e.target === cvs) { updateCoords(e); dropRally(held.id); }
      mouse.down = false; mouse.dragStart = null;
      return;
    }
    if (mouse.dragging && mouse.dragStart && Math.hypot(mouse.ix - mouse.dragStart.ix, mouse.iy - mouse.dragStart.iy) * cam.zoom < 18) mouse.dragging = false;
    if (mouse.dragging && mouse.dragStart) {
      const x1 = Math.min(mouse.dragStart.ix, mouse.ix), x2 = Math.max(mouse.dragStart.ix, mouse.ix);
      const y1 = Math.min(mouse.dragStart.iy, mouse.iy), y2 = Math.max(mouse.dragStart.iy, mouse.iy);
      state.selectedUnits.clear();
      for (const u of state.units) if (u.owner === state.myId) {
        const pt = isoPos(u.x / TILE, u.y / TILE, getHeight(state, Math.floor(u.x / TILE), Math.floor(u.y / TILE))), def = data.UNITS[u.unitId] || { sz:22 };
        const cy = pt.y - (def.flying ? def.sz * 0.42 : 0);
        if (pt.x >= x1 && pt.x <= x2 && ((pt.y >= y1 && pt.y <= y2) || (cy >= y1 && cy <= y2))) state.selectedUnits.add(u.id);
      }
    } else if (e.target === cvs) {
      if (handleRallyClick()) { /* rally point set or cleared */ }
      else if (state.selectedUnits.size > 0) {
        const hostile = o => o.owner === state.opId || o.owner === 3;
        const tipped = coachPropAt(state, mouse.sx, mouse.sy); // clicking the tree/rock tip targets its prop
        const hit = tipped ? { type:'prop', obj:tipped } : pickTarget({ unit: hostile, chest: true, bldg: b => hostile(b) || b.owner === state.myId, prop: true });
        const type = hit?.type, mine = type === 'bldg' && hit.obj.owner === state.myId;
        const tgt = (type === 'unit' || (type === 'bldg' && !mine)) ? hit.obj : null;
        const patrol = mine ? hit.obj : null;
        const ep = type === 'prop' ? hit.obj : null;
        const dest = type === 'chest' ? hit : { x:mouse.wx, y:mouse.wy };
        if (ep) coachPropOrdered(state, ep);
        if (state.pvpMode === 'guest') {
          window.NET.send({ type:'ORDER', ids:[...state.selectedUnits], tgtId:tgt ? tgt.id : null, patrolId:patrol ? patrol.id : null, propId:ep ? ep.id : null, x:Math.round(dest.x), y:Math.round(dest.y) });
        } else {
          let idx = 0, total = state.selectedUnits.size || 1;
          for (const u of state.units) if (state.selectedUnits.has(u.id)) {
            if (patrol) { u.order = { type:'patrol', bldgId:patrol.id, angle:(idx++ / total) * Math.PI * 2 }; }
            else if (ep) u.order = { type:'attackProp', id:ep.id };
            else u.order = tgt ? { type:'attack', id:tgt.id } : { type:'move', x:dest.x + (Math.random() - 0.5) * 16, y:dest.y + (Math.random() - 0.5) * 16 };
          }
        }
        if (patrol) addRing(state, patrol.x, patrol.y, Math.max(patrol.w, patrol.h) * 0.75, '#38bdf8', false);
        else if (ep) addRing(state, ep.x, ep.y, 1.3, '#f5c451', false);
        else addRing(state, tgt ? tgt.x : dest.x, tgt ? tgt.y : dest.y, 0.8, tgt ? '#fb7185' : '#4ade80', false);
        sfxUI('order');
      } else {
        const own = pickTarget({ unit: u => u.owner === state.myId, bldg: isMySpawner });
        if (own?.type === 'unit') state.selectedUnits.add(own.obj.id);
        else {
          if (own) rangeBldgId = own.obj.id; // shows its rally point
          // left-click on an attacking or healing structure shows its reach, without the menu
          const turret = pickTarget({ bldg: b => { const d = getStructDef(data, b.cardId); return d?.range > 0 || d?.healPerSec > 0; } });
          if (!own && turret?.type === 'bldg') rangeBldgId = turret.obj.id;
        }
      }
    }
    mouse.down = false; mouse.dragging = false; mouse.dragStart = null;
  }
});

cvs.addEventListener('contextmenu', e => e.preventDefault());

if (window.NET) {
  window.NET.setHandlers({
    onCode: (code) => { document.getElementById('pvp-code-box').style.display = 'block'; document.getElementById('pvp-code').textContent = code; },
    onStatus: (s) => { document.getElementById('pvp-status').textContent = s; },
    onConnected: (role) => { document.getElementById('pvp-modal').style.display = 'none'; initGame(role, null, role === 'host' && hostCoop ? 'defense' : 'skirmish'); },
    onData: (msg) => {
      if (!state) return;
      if (msg.type === 'SEED' && state.pvpMode === 'guest') { remoteStyle = String(msg.style || ''); initGame('guest', msg.seed, msg.gameMode || curGameMode, msg.mapType); return; }
      if (msg.type === 'STYLE') {
        remoteStyle = String(msg.s || '');
        if (state.pvpMode === 'host') handleHostAction(data, state, ui, msg);
        else if (state.pvpMode === 'guest') {
          (state.styles ||= { 1: '', 2: '' })[1] = remoteStyle;
          window.ART?.setPlayerStyles?.(state.styles);
        }
        return;
      }
      if (msg.type === 'REMATCH_REQ') {
        rematch.op = true;
        if (rematch.me && state.pvpMode === 'host') { initGame('host', null, curGameMode); sendHostSnapshot(data, state, true); }
        else document.getElementById('omsg').textContent = 'Opponent wants a rematch! Click Play Again to continue.';
        return;
      }
      if (msg.type === 'REMATCH_START' && state.pvpMode === 'guest') { initGame('guest', null, curGameMode); return; }
      if (state.pvpMode === 'host') handleHostAction(data, state, ui, msg);
      else if (state.pvpMode === 'guest' && msg.type === 'SNAP') applyGuestSnapshot(data, state, ui, msg, !!(dragCard && dragCard.started));
    },
    onClose: (reason) => {
      remoteStyle = '';
      document.getElementById('pvp-status').textContent = reason;
      document.getElementById('pvp-code-box').style.display = 'none';
      if (state?.pvpMode) { showToast(reason, '#fb7185', '#fecdd3'); initGame(null, null, curGameMode); }
    }
  });
}

const togglePvp = (force) => { const m = document.getElementById('pvp-modal'); m.style.display = (force !== undefined ? force : m.style.display !== 'flex') ? 'flex' : 'none'; };
const openRoom = coop => {
  hostCoop = coop;
  document.getElementById('room-title').textContent = coop ? 'Co-op (Room Code)' : '⚔ Friend PvP (Room Code)';
  document.getElementById('b-pvp-leave').textContent = coop ? 'Leave Co-op' : 'Leave PvP';
  togglePvp(true);
};
document.getElementById('b-pvp').onclick = () => openRoom(false);
document.getElementById('b-coop').onclick = () => openRoom(true);

const settings = document.getElementById('settings-modal'), speedIn = document.getElementById('set-wasd');
let camSpeed = 1;
try { camSpeed = Number(localStorage.getItem('cam-speed')) || 1; } catch {}
const showSpeed = () => { document.getElementById('set-wasd-val').textContent = `${Math.round(camSpeed * 100)}%`; };
speedIn.value = camSpeed * 100; showSpeed();
speedIn.oninput = () => { camSpeed = speedIn.value / 100; showSpeed(); try { localStorage.setItem('cam-speed', camSpeed); } catch {} };
speedIn.onchange = () => speedIn.blur();
const mapIn = document.getElementById('set-map');
mapIn.value = mapPref;
if (!mapIn.value) mapIn.value = mapPref = 'random'; // saved choice no longer exists
mapIn.onchange = () => { mapPref = mapIn.value; mapIn.blur(); try { localStorage.setItem('map-type', mapPref); } catch {} };
const perfIn = document.getElementById('set-perf');
try { perfIn.checked = localStorage.getItem('perf-mode') === '1'; } catch {}
const applyPerf = () => { window.PERF_MODE = perfIn.checked; document.documentElement.classList.toggle('perf', perfIn.checked); };
perfIn.onchange = () => { applyPerf(); perfIn.blur(); try { localStorage.setItem('perf-mode', perfIn.checked ? '1' : '0'); } catch {} };
applyPerf();

let tipsEnabled = true, seenTips = new Set(), tipQueue = [], lastTipAt = -99, tipHideT = null, hoveredPill = null;
try { tipsEnabled = localStorage.getItem('cb-tips-on') !== '0'; } catch {}
try { seenTips = new Set(JSON.parse(localStorage.getItem('cb-tips-seen') || '[]')); } catch {}
window.SHOW_TIPS = tipsEnabled;

const PILL_RES = {
  gold:           { pill:null,                  inc:'u-inc',                label:'Gold',             pillLabel:'Gold',      get:(s, id) => s.income[id],            col:'#f5c451', rule:'Used to buy cards in the Shop and Reroll.' },
  wheat:          { pill:'pill-wheat',          inc:'u-wh-inc',             label:'Wheat',            pillLabel:'Wheat',     get:(s, id) => s.wheatInc[id],          col:'#fde047', rule:'6 Wheat auto-boosts a Barracks spawn by +35% charge.' },
  stone:          { pill:'pill-stone',          inc:'u-st-inc',             label:'Stone',            pillLabel:'Stone',     get:(s, id) => s.stoneInc[id],          col:'#cbd5e1', rule:'Auto-repairs damaged buildings every 3s (9 HP per Stone).' },
  lumber:         { pill:'pill-lumber',         inc:'u-lb-inc',             label:'Lumber',           pillLabel:'Lumber',    get:(s, id) => s.lumberInc?.[id] || 0,  col:'#a3e635', rule:'6 Lumber auto-boosts vehicle spawners by +35% (also feeds Smithy).' },
  food:           { pill:'pill-food',           inc:'u-food-inc',           label:'Apples',           pillLabel:'Apples',    get:(s, id) => s.foodInc?.[id] || 0,    col:'#f87171', rule:'Wounded non-vehicle units auto-eat Apples every 3s (20 HP each).' },
  gem:            { pill:'pill-gem',            inc:'u-gem-inc',            label:'Prisms',           pillLabel:'Prisms',    get:(s, id) => s.gemInc?.[id] || 0,     col:'#e879f9', rule:'Auto-spent to speed up your timed card draw meter (up to 75%).' },
  faith:          { pill:'pill-faith',          inc:'u-faith-inc',          label:'Faith',            pillLabel:'Faith',     get:(s, id) => s.faithInc?.[id] || 0,   col:'#fef08a', rule:'+1% unit DMG per Faith (max 100). Lose 1 Faith when a unit dies.' },
  steel:          { pill:'pill-steel',          inc:'u-steel-inc',          label:'Steel',            pillLabel:'Steel',     get:(s, id) => s.steelInc?.[id] || 0,   col:'#94a3b8', rule:'3 Steel auto-grants +20 Shield (SHD) to each new combat unit.' },
  fireshard:      { pill:'pill-fireshard',      inc:'u-fireshard-inc',      label:'Fire Shards',      pillLabel:'Fire',      get:(s, id) => s.fireshardInc?.[id] || 0,      col:'#fb923c', rule:'10 Fire Shards forge a castable Fire Gem in your bottom tray.' },
  iceshard:       { pill:'pill-iceshard',       inc:'u-iceshard-inc',       label:'Ice Shards',       pillLabel:'Ice',       get:(s, id) => s.iceshardInc?.[id] || 0,       col:'#67e8f9', rule:'10 Ice Shards forge a castable Ice Gem in your bottom tray.' },
  lightningshard: { pill:'pill-lightningshard', inc:'u-lightningshard-inc', label:'Lightning Shards', pillLabel:'Lightning', get:(s, id) => s.lightningshardInc?.[id] || 0, col:'#facc15', rule:'10 Lightning Shards forge a castable Lightning Gem in your bottom tray.' },
  watershard:     { pill:'pill-watershard',     inc:'u-watershard-inc',     label:'Water Shards',     pillLabel:'Water',     get:(s, id) => s.watershardInc?.[id] || 0,     col:'#3b82f6', rule:'10 Water Shards forge a castable Water Gem in your bottom tray.' }
};

for (const [key, cfg] of Object.entries(PILL_RES)) {
  const incEl = document.getElementById(cfg.inc);
  if (incEl) incEl.textContent = cfg.pillLabel;
  const pillEl = (cfg.pill && document.getElementById(cfg.pill)) || incEl?.closest('[data-tip], .pill') || incEl?.parentElement;
  if (pillEl) pillEl.dataset.resKey = key;
}

function pillTooltipHtml(pill) {
  const key = pill?.dataset?.resKey;
  if (key && PILL_RES[key] && state) {
    const cfg = PILL_RES[key], rate = cfg.get(state, state.myId) || 0;
    return `<b>${cfg.label}</b> <span style="color:${cfg.col}">(+${rate.toFixed(1)}/s)</span><br><span style="color:var(--mut)">${cfg.rule}</span>`;
  }
  if (pill?.querySelector?.('#u-kg') && state) {
    const k = state.kingdom?.[state.myId] || 0;
    return `<b>Kingdom Score: ${k}</b><br><span style="color:var(--mut)">Unique structure types (+10 HP per score to all buildings).<br>• 10: +1 Shop Slot<br>• 20: +10% Draw Speed<br>• 30: +1 Shop Slot</span>`;
  }
  return pill?.dataset?.tip || '';
}

const TUT_STEPS = [
  { text:'Drag a card from your hand to play it.', icon:'assets/handtut.png' },
  { text:'Right click drag or WASD to pan the screen', icon:'assets/pantut.png' },
  { text:'Use scroll wheel or Q and E to zoom', icon:'assets/zoomtut.png' },
  { text:'Open the shop with the shop button above your hand to buy cards for your deck', icon:'assets/shoptut.png' },
  { text:'Hover the resources at the top left of your screen to see what each one does.', icon:'assets/resourcetut.png' },
  { text:"The blue bar above your hand draws you a card each time it fills. While your hand is full (9 cards), it banks 10 Prisms instead, which are consumed to boost your future draws. Click to dismiss this message.", icon:'assets/drawtut.png' }
];
let tutStep = 0, tutPan = 0, tutZoom = 0, tutDoneAt = 0, tutShownStep = -1;
try { tutStep = Math.max(0, Math.min(TUT_STEPS.length, Number(localStorage.getItem('cb-tut-step') || 0))); } catch {}

const tutBox = document.createElement('div');
tutBox.id = 'field-note';
tutBox.style.cssText = 'position:fixed;right:12px;top:calc(var(--top-h, 48px) + 12px);z-index:45;max-width:460px;min-height:122px;display:none;align-items:center;gap:14px;background:rgba(14,20,36,0.95);border:2px solid #38bdf8;padding:12px 18px 15px 14px;color:#eef6f2;font:15px/1.4 "Quantico",monospace;box-shadow:0 0 18px rgba(56,189,248,0.45),inset 0 0 10px rgba(56,189,248,0.16),4px 4px 0 rgba(0,0,0,0.8)';
tutBox.innerHTML = '<img id="tut-img" alt="" style="width:102px;height:102px;object-fit:contain;image-rendering:pixelated;flex-shrink:0" onerror="this.style.display=\'none\'"><div id="tut-txt"></div><div style="position:absolute;left:0;right:0;bottom:0;height:3px;background:#090E1A"><div id="tut-bar" style="height:100%;width:0%;background:#38bdf8;transition:width 0.12s"></div></div>';
document.body.appendChild(tutBox);
tutBox.onclick = () => { if (tutStep === 5) completeTutStep(5); };

// --- tutorial arrows ---
const tutArrow = document.createElement('div');
tutArrow.style.cssText = 'position:fixed;left:0;top:0;width:40px;height:48px;z-index:46;pointer-events:none;display:none';
tutArrow.innerHTML = '<svg width="40" height="48" viewBox="0 0 40 48" style="display:block;overflow:visible;filter:drop-shadow(0 0 6px #38bdf8)"><path d="M13 2H27V24H37L20 46L3 24H13Z" fill="#38bdf8" stroke="#e0f2fe" stroke-width="2.5"/></svg>';
document.body.appendChild(tutArrow);
tutArrow.firstChild.animate?.([{ opacity:1 }, { opacity:0.2 }], { duration:450, direction:'alternate', iterations:Infinity, easing:'ease-in-out' });

// tutorial step -> what to point at; steps not listed (pan, zoom, draw bar) get no arrow
const TUT_ARROWS = {
  0: { find: () => document.querySelectorAll('#hand-row .card'), below:false },
  3: { find: () => document.querySelectorAll('#b-shop'), below:false },
  4: { find: () => document.querySelectorAll('#topbar [data-res-key]'), below:true }
};

function placeTutArrow() {
  requestAnimationFrame(placeTutArrow);
  const target = TUT_ARROWS[tutStep];
  const covered = [...document.querySelectorAll('.modal')].some(m => getComputedStyle(m).display !== 'none');
  const rects = target && tipsEnabled && !tutDoneAt && !covered && tutBox.style.display !== 'none'
    ? [...target.find()].map(el => el.getBoundingClientRect()).filter(r => r.width && r.height) : [];
  if (!rects.length) { tutArrow.style.display = 'none'; return; }
  const left = Math.min(...rects.map(r => r.left)), right = Math.max(...rects.map(r => r.right));
  const bob = Math.abs(Math.sin(performance.now() / 260)) * 8;
  const y = target.below
    ? Math.max(...rects.map(r => r.bottom)) + 6 + bob
    : Math.min(...rects.map(r => r.top)) - 54 - bob;
  tutArrow.style.display = 'block';
  tutArrow.style.transform = `translate(${(left + right) / 2 - 20}px, ${y}px) rotate(${target.below ? 180 : 0}deg)`;
}
requestAnimationFrame(placeTutArrow);

function completeTutStep(step) {
  if (!tipsEnabled || tutStep !== step || tutDoneAt) return;
  const bar = document.getElementById('tut-bar');
  if (bar) { bar.style.background = '#4ade80'; bar.style.width = '100%'; }
  tutDoneAt = performance.now();
  setTimeout(() => {
    tutDoneAt = 0;
    if (tutStep !== step) return;
    tutStep = step + 1; tutPan = 0; tutZoom = 0; tutShownStep = -1;
    try { localStorage.setItem('cb-tut-step', String(tutStep)); } catch {}
    renderTut();
  }, 420);
}

function renderTut() {
  if (!tipsEnabled || !state || state.over || tutStep >= TUT_STEPS.length) {
    tutBox.style.display = 'none'; tutShownStep = -1; return;
  }
  const prog = tutStep === 1 ? tutPan : (tutStep === 2 ? tutZoom : 0);
  if (tutShownStep !== tutStep) {
    tutShownStep = tutStep;
    const step = TUT_STEPS[tutStep], img = document.getElementById('tut-img');
    if (img) { img.style.display = ''; img.src = step.icon; }
    document.getElementById('tut-txt').textContent = step.text;
    const bar = document.getElementById('tut-bar');
    if (bar) { bar.style.background = '#38bdf8'; bar.style.width = `${Math.min(100, prog * 100)}%`; }
    tutBox.style.cursor = tutStep === 5 ? 'pointer' : 'default';
    tutBox.style.display = 'flex';
    tutBox.animate?.([{ transform:'translateX(14px)', opacity:0 }, { transform:'translateX(0)', opacity:1 }], { duration:180, easing:'ease-out' });
  } else if ((tutStep === 1 || tutStep === 2) && !tutDoneAt) {
    const bar = document.getElementById('tut-bar');
    if (bar) bar.style.width = `${Math.min(100, prog * 100)}%`;
  }
}

const perfRow = perfIn.closest('label') || perfIn.parentElement;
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
  perfRow.insertAdjacentHTML('afterend', '<div style="margin-top:8px;display:flex;align-items:center;justify-content:space-between;gap:8px"><label style="display:flex;align-items:center;gap:6px;cursor:pointer;margin:0"><input type="checkbox" id="set-tips"> Show Tutorial Tips</label><button type="button" class="btn" id="b-tips-reset" style="font-size:12px;padding:3px 9px">Reset Tips</button></div>');
  const tipsIn = document.getElementById('set-tips'), resetBtn = document.getElementById('b-tips-reset');
  tipsIn.checked = tipsEnabled;
  tipsIn.onchange = () => {
    tipsEnabled = window.SHOW_TIPS = tipsIn.checked;
    renderTut();
    tipsIn.blur();
    try { localStorage.setItem('cb-tips-on', tipsEnabled ? '1' : '0'); } catch {}
  };
  resetBtn.onclick = () => {
    tutStep = 0; tutPan = 0; tutZoom = 0; tutDoneAt = 0; tutShownStep = -1; rotateHintCount = 0; unitHoverHintCount = 0;
    if (state) state.coach = null;
    tipsEnabled = window.SHOW_TIPS = tipsIn.checked = true;
    try { localStorage.setItem('cb-tut-step', '0'); localStorage.setItem('cb-tips-on', '1'); } catch {}
    renderTut();
    showToast('Tutorial tips reset', '#67e8f9', '#e0f2fe', '', 1800);
  };
}
document.getElementById('b-settings').onclick = () => { settings.style.display = 'flex'; };
document.getElementById('b-settings-close').onclick = () => { settings.style.display = 'none'; };
document.getElementById('b-pvp-close').onclick = () => togglePvp(false);
let hostCoop = false;
document.getElementById('b-pvp-host').onclick = () => window.NET.host();
document.getElementById('b-pvp-join').onclick = () => window.NET.join(document.getElementById('pvp-join-in').value);
document.getElementById('pvp-join-in').onkeydown = (e) => { if (e.key === 'Enter') window.NET.join(e.target.value); };
document.getElementById('b-pvp-leave').onclick = () => { window.NET.close(); togglePvp(false); initGame(null, null, curGameMode); };

const toggleShop = (force) => {
  const wasOpen = shopOpen;
  shopOpen = force !== undefined ? force : !shopOpen;
  if (wasOpen && !shopOpen) {
    sfxUI('shopClose');
    document.getElementById('tip').style.display = 'none';
  }
  document.getElementById('shop-modal').style.display = shopOpen ? 'flex' : 'none';
  if (shopOpen) completeTutStep(3);
  if (shopOpen && state) renderHUD();
};
const toggleMute = () => { if (!window.SFX) return; window.SFX.toggleMute(); document.getElementById('vol-sfx').value = window.SFX.getVolumes().sfx * 100; };

function rerollShop() {
  if (!state) return;
  const rCost = getRerollCost(state.p[state.myId]);
  if (state.gold[state.myId] < rCost) return;
  sfxUI('reroll');
  document.getElementById('tip').style.display = 'none';
  if (state.pvpMode === 'guest') window.NET.send({ type:'REROLL' });
  else rerollShopCards(data, state, ui, state.myId);
}

document.getElementById('b-skirmish').onclick = () => {
  if (state?.pvpMode) window.NET.close();
  initGame(null, null, 'skirmish');
};
document.getElementById('s-diff').onchange = (e) => {
  setSkirmishDiff(e.target.value);
  e.target.blur();
  initGame(null, null, 'skirmish');
};
document.getElementById('b-defense').onclick = () => {
  if (state?.pvpMode) window.NET.close();
  initGame(null, null, 'defense');
};
let shopPopping = false;
document.getElementById('b-shop').onpointerdown = (e) => { if (e.button === 0 && !shopPopping) sfxUI('shopOpen'); };
document.getElementById('b-shop').onclick = (e) => {
  if (shopPopping) return;
  shopPopping = true;
  if (e.detail === 0) sfxUI('shopOpen');
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    e.currentTarget.animate([
      { transform:'translateY(5px) scale(1.04, 0.88)' },
      { transform:'translateY(-4px) scale(0.97, 1.09)', offset:0.35 },
      { transform:'translateY(1px) scale(1.02, 0.97)', offset:0.65 },
      { transform:'none' }
    ], { duration:280, easing:'ease-out' });
    e.currentTarget.querySelector('.res-icon')?.animate([
      { transform:'none' },
      { transform:'translateY(-7px) rotate(-12deg)', offset:0.45 },
      { transform:'none' }
    ], { duration:260, delay:40, easing:'ease-out' });
  }
  setTimeout(() => { shopPopping = false; toggleShop(true); }, 150);
};
document.getElementById('b-shop-close').onclick = () => toggleShop(false);
document.getElementById('shop-modal').onclick = e => { if (e.target.id === 'shop-modal') toggleShop(false); };
document.getElementById('b-chest-skip').onclick = () => {
  if (state?.pvpMode === 'guest') window.NET.send({ type:'CHEST_PICK', id:null });
  else if (state?.pvpMode === 'host') state.p[1].pendingChest = null;
  chestOpen = false; document.getElementById('chest-modal').style.display = 'none';
};
const audioPanel = document.getElementById('audio-panel');
document.getElementById('b-audio').onclick = e => e.currentTarget.classList.toggle('active', audioPanel.classList.toggle('open'));
for (const [id, key, setter] of [['vol-sfx', 'sfx', 'setSfxVolume'], ['vol-music', 'music', 'setMusicVolume']]) {
  const slider = document.getElementById(id);
  if (window.SFX) slider.value = window.SFX.getVolumes()[key] * 100;
  slider.oninput = () => window.SFX?.[setter](slider.value / 100);
  slider.onchange = () => slider.blur();
}
window.addEventListener('pointerdown', e => {
  if (e.target.closest?.('#audio-menu')) return;
  audioPanel.classList.remove('open'); document.getElementById('b-audio').classList.remove('active');
});

window.addEventListener('keydown', e => {
  if (document.activeElement?.tagName === 'INPUT') return;
  keys[e.code] = true;
  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) {
      if (state?.earthDrag) { state.earthDrag.rot ^= 1; return; }
      if (rotateHeldBuilding()) return;
      if (shopOpen) rerollShop();
    }
    return;
  }
  if ((e.code === 'AltLeft' || e.code === 'AltRight') && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    if (!e.repeat && state) {
      closeBldgPanel();
      state.selectedUnits.clear();
      for (const u of state.units) if (u.owner === state.myId && !isWorker(data, state, u)) state.selectedUnits.add(u.id);
      sfxUI('order');
    }
  }
  if ((e.code === 'ControlLeft' || e.code === 'ControlRight') && !e.repeat && state?.coop && !state.over) {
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
  if (e.code === 'KeyP' && !e.repeat && state) { state.peaceful[state.myId] = !state.peaceful[state.myId]; if (state.pvpMode === 'guest') window.NET.send({ type:'PEACE', val: state.peaceful[state.myId] }); sfxUI('order'); }
  if ((e.code === 'Tab' && !e.altKey) || e.code === 'KeyB') { e.preventDefault(); if (!chestOpen && !e.repeat) { if (!shopOpen) sfxUI('shopOpen'); toggleShop(); } }
  if (e.code === 'KeyM') toggleMute();
  if (e.code === 'KeyV' && !e.repeat && ctx.setDither) {
    ditherMode = (ditherMode + 1) % ctx.ditherModes;
    ctx.setDither(ditherMode);
    try { localStorage.setItem('dither', ditherMode); } catch {}
  }
  if (e.code === 'Escape') { if (shopOpen) toggleShop(false); else { closeBldgPanel(); rallyDrag = null; mouse.down = false; if (state) state.selectedUnits.clear(); } }
});
window.addEventListener('keyup', e => { keys[e.code] = false; if (e.code === 'AltLeft' || e.code === 'AltRight') e.preventDefault(); });
window.addEventListener('blur', () => { keys = {}; rallyDrag = null; });

document.getElementById('b-reroll').onclick = rerollShop;
document.getElementById('b-pause').onclick = () => { if (state && !state.pvpMode) { paused = !paused; document.getElementById('b-pause').classList.toggle('active', paused); } };
const guideEl = document.getElementById('guide');
if (guideEl) {
  const TABS = [
    ['Controls', `<b>Cards:</b> Drag onto the map to build, summon, or cast. Drag within hand to reorder.<br><b>Buildings:</b> <code>Space</code> flips orientation. Right-click a building to Inspect or Demolish.<br><b>Units:</b> Click or drag-box to select (<code>Alt</code> = all combat troops). Click ground to move, enemies/trees/rocks to attack, or a friendly building to <b>Patrol (+25 SHD)</b>.<br><b>Rally Points:</b> Drag out of a spawner to set a rally point (double-click or click its flag to clear).<br><b>Other:</b> <code>Tab</code>/<code>B</code> Shop • <code>P</code> Peaceful hold • <code>Ctrl</code> Co-op ping.`],
    ['Cards &amp; Upgrades', `<b>Discard Cycle:</b> Spells discard when cast; unit &amp; building cards return to your discard pile once destroyed (unless <i>Exhaust</i>).<br><b>Resummon Upgrades:</b> Playing the same unit card copy a 2nd+ time opens the upgrade tray—upgrades apply to all living and future copies.<br><b>Fusions:</b> Collecting matching upgrades unlocks fused evolutions in the pool.<br><b>Card Burners:</b> Drop unwanted cards onto a Burner structure to permanently remove them from your deck.<br><b>Shop:</b> Reroll cost rises by +1g per reroll and drops by 1 on each timed draw.`],
    ['Resources &amp; Kingdom', `<b>Gold:</b> Buys Shop cards &amp; Rerolls.<br><b>Wheat / Lumber:</b> 6 Wheat boosts Barracks spawn charge +35%; 6 Lumber boosts vehicle spawners.<br><b>Stone / Apples:</b> Stone auto-repairs buildings every 3s (9 HP); Apples heal wounded units (20 HP).<br><b>Prisms / Faith / Steel:</b> Prisms speed up draw; Faith adds +1% unit DMG per point (-1 on death); 3 Steel grants +20 SHD to new troops.<br><b>Shards:</b> 10 elemental shards forge a castable Gem in your bottom tray.<br><b>Kingdom:</b> Unique building count (+10 HP each) unlocks rewards at 10, 20, and 30.`],
    ['Terrain &amp; Co-op', `<b>High Ground:</b> +10% DMG per height level above your target (up to +30%).<br><b>Water:</b> -50% walk speed, washes off Burn, and conducts Chain Lightning to all wet ground units.<br><b>Roads &amp; Veins:</b> Roads give +12% speed. Mines earn 100% on Gold Veins (50% off-vein).<br><b>Monuments &amp; Chests:</b> Place any structure in a Monument's zone for its buff; touch Chests with a unit to draft a card.<br><b>Co-op:</b> Purple circle shows your partner's view; press <code>Ctrl</code> to ping.`]
  ];
  guideEl.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px"><div id="guide-tabs" style="display:flex;flex-wrap:wrap;gap:6px"></div><button type="button" class="btn" id="b-guide-close" style="padding:2px 8px">×</button></div><div id="guide-body" style="line-height:1.5"></div>`;
  const tabsBox = guideEl.querySelector('#guide-tabs'), bodyBox = guideEl.querySelector('#guide-body');
  const setTab = i => {
    [...tabsBox.children].forEach((b, idx) => b.classList.toggle('active', idx === i));
    bodyBox.innerHTML = TABS[i][1];
  };
  TABS.forEach(([title], i) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = title;
    b.onclick = () => setTab(i); tabsBox.appendChild(b);
  });
  guideEl.querySelector('#b-guide-close').onclick = () => { guideEl.style.display = 'none'; };
  setTab(0);
}
document.getElementById('b-guide').onclick = () => { const g = document.getElementById('guide'); g.style.display = g.style.display === 'block' ? 'none' : 'block'; };
const shareEl = id => document.getElementById(id);
const shareSay = text => { shareEl('share-status').textContent = text; };
for (const id of ['share-in', 'share-out']) for (const type of ['keydown', 'keyup']) shareEl(id).addEventListener(type, e => e.stopPropagation());

shareEl('b-share').onclick = async () => {
  shareEl('share-modal').style.display = 'flex';
  shareEl('share-out').value = ''; shareEl('share-in').value = ''; shareSay('');
  if (state?.pvpMode) { shareEl('share-modal').style.display = 'none'; return; }
  try { shareEl('share-out').value = await encodeWorld(state); }
  catch { shareSay('Could not create a save code in this browser.'); }
};
shareEl('b-share-close').onclick = () => { shareEl('share-modal').style.display = 'none'; };
shareEl('b-share-copy').onclick = () => {
  const box = shareEl('share-out'); if (!box.value) return;
  box.select();
  navigator.clipboard?.writeText(box.value).then(() => shareSay('Copied!'), () => shareSay('Press Ctrl+C to copy.'));
  if (!navigator.clipboard) shareSay('Press Ctrl+C to copy.');
};
shareEl('b-share-load').onclick = async () => {
  let world;
  try { world = await decodeWorld(shareEl('share-in').value); }
  catch { shareSay("That code didn't work. Make sure you pasted all of it."); return; }
  if (state.pvpMode) window.NET.close();
  if (SKIRMISH_DIFFS.includes(world.diff) && world.gameMode !== 'defense') setSkirmishDiff(world.diff);
  initGame(null, world.seed, world.gameMode === 'defense' ? 'defense' : 'skirmish', world.mapType || 'classic');
  state = world;
  state.styles = { 1: myStyle, 2: '' };
  window.ART?.setPlayerStyles?.(state.styles);
  terrainCvs = window.ART.buildTerrain(state.cols, state.rows, state.land, state.rocks, state.water, state.veins, state.roads, state.heights, state.depths);
  shareEl('share-modal').style.display = 'none';
  if (state.won) showWin(); // a saved won world still offers Play Again
  renderHUD();
};

document.getElementById('b-reset').onclick = () => { if (state?.pvpMode) window.NET.close(); initGame(null, null, curGameMode); };
document.getElementById('b-win-again').onclick = () => initGame(null, null, curGameMode);
document.getElementById('b-again').onclick = () => {
  if (!state?.pvpMode) { initGame(null, null, curGameMode); return; }
  rematch.me = true; document.getElementById('b-again').disabled = true;
  if (state.pvpMode === 'host' && rematch.op) { initGame('host', null, curGameMode); sendHostSnapshot(data, state, true); }
  else { window.NET.send({ type:'REMATCH_REQ' }); document.getElementById('omsg').textContent = 'Rematch requested — waiting for opponent...'; }
};

function stepCam(rawDt) {
  const sp = (680 / cam.zoom) * rawDt * camSpeed, px = cam.x, py = cam.y;
  if (keys['ArrowUp'] || keys['KeyW']) cam.y -= sp;
  if (keys['ArrowDown'] || keys['KeyS']) cam.y += sp;
  if (keys['ArrowLeft'] || keys['KeyA']) cam.x -= sp;
  if (keys['ArrowRight'] || keys['KeyD']) cam.x += sp;
  clampCam();
  const zDir = (keys['KeyE'] ? 1 : 0) - (keys['KeyQ'] ? 1 : 0);
  if (zDir) {
    const cx = cam.x + (viewW / cam.zoom) / 2, cy = cam.y + (viewH / cam.zoom) / 2;
    cam.zoom = Math.max(1.3 * baseScale, Math.min(3.8 * baseScale, cam.zoom * Math.exp(zDir * rawDt * 1.1)));
    cam.x = cx - (viewW / cam.zoom) / 2; cam.y = cy - (viewH / cam.zoom) / 2; clampCam();
    if (tutStep === 2 && !tutDoneAt) {
      tutZoom = Math.min(1, tutZoom + rawDt * 2.0);
      renderTut();
      if (tutZoom >= 1) completeTutStep(2);
    }
  }
  if (tutStep === 1 && !tutDoneAt && (cam.x !== px || cam.y !== py)) {
    tutPan = Math.min(1, tutPan + rawDt * 2.2);
    renderTut();
    if (tutPan >= 1) completeTutStep(1);
  }
}

function tickFrame(dt) {
  try {
    stepCam(dt);
    if (state) state.view = { x: cam.x, y: cam.y, w: viewW / cam.zoom, h: viewH / cam.zoom };
    if (state.pvpMode === 'host' && state.over && (pingT += dt) >= 3.0) { pingT = 0; window.NET.send({ type:'PING' }); }
    if (state.pvpMode === 'guest' && !state.over && (snapTimer -= dt) <= 0) { snapTimer = 0.1; window.NET?.send({ type:'VIEW', v: state.view }, true); }
    if (chestOpen && state.pvpMode && (chestAutoTimer -= dt) <= 0) { chestOpen = false; document.getElementById('chest-modal').style.display = 'none'; }
    if (paused || (!state.pvpMode && (chestOpen || shopOpen)) || state.over) return;
    stepSimulation(data, state, ui, dt, speedMult);
    if (state.pvpMode === 'host' && !state.over && (snapTimer -= dt) <= 0) { snapTimer = 0.09; sendHostSnapshot(data, state, false); }
  } catch (err) {
    if (!lastErr) { lastErr = String(err?.message || err); console.error(err); }
  }
}

const sway = { x:0, y:0, zoom:0, ax:0, ay:0, lean:[0, 0], dx:[0, 0], dy:[0, 0], sL:'0deg', sX:'0px', sY:'0px' };
function swayHand(dt) {
  if (dt <= 0) return;
  const moved = cam.x !== sway.x || cam.y !== sway.y || cam.zoom !== sway.zoom;
  if (!moved && sway.lean[0] === 0 && sway.lean[1] === 0 && sway.dx[0] === 0 && sway.dx[1] === 0 && sway.dy[0] === 0 && sway.dy[1] === 0) {
    sway.ax = sway.ay = 0;
    return;
  }
  const panned = sway.zoom === cam.zoom;
  const vx = panned ? (cam.x - sway.x) * cam.zoom / dt : 0, vy = panned ? (cam.y - sway.y) * cam.zoom / dt : 0;
  sway.x = cam.x; sway.y = cam.y; sway.zoom = cam.zoom;
  if (Math.abs(vx) > 20) {
    if (sway.ax && Math.sign(vx) !== Math.sign(sway.ax)) sway.ax = 0;
    sway.ax += (vx - sway.ax) * Math.min(1, dt * 2.6);
  } else sway.ax = 0;
  if (Math.abs(vy) > 20) {
    if (sway.ay && Math.sign(vy) !== Math.sign(sway.ay)) sway.ay = 0;
    sway.ay += (vy - sway.ay) * Math.min(1, dt * 2.6);
  } else sway.ay = 0;
  const evx = Math.sign(vx) * Math.max(0, Math.abs(vx) - Math.abs(sway.ax));
  const evy = Math.sign(vy) * Math.max(0, Math.abs(vy) - Math.abs(sway.ay));
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const spring = (s, push, max) => {
    const target = still ? 0 : Math.max(-max, Math.min(max, push));
    s[1] += ((target - s[0]) * 68 - s[1] * 9.5) * dt;
    s[0] += s[1] * dt;
    if (target === 0 && Math.abs(s[0]) < 0.04 && Math.abs(s[1]) < 0.12) { s[0] = 0; s[1] = 0; }
    return s[0].toFixed(2);
  };
  const l = `${spring(sway.lean, evx * 0.022, 14)}deg`;
  const x = `${spring(sway.dx, -evx * 0.055, 44)}px`;
  const y = `${spring(sway.dy, -evy * 0.045, 26)}px`;
  if (l === sway.sL && x === sway.sX && y === sway.sY) return;
  sway.sL = l; sway.sX = x; sway.sY = y;
  const hr = document.getElementById('hand-row'), gr = document.getElementById('gem-row');
  hr.style.setProperty('--lean', l); hr.style.setProperty('--drag-x', x); hr.style.setProperty('--drag-y', y);
  hr.style.setProperty('--bunch', `${(-Math.abs(sway.dx[0]) * 0.14).toFixed(2)}px`);
  for (const el of [gr, document.getElementById('earth-row'), document.getElementById('deck-pile')]) { if (!el) continue; el.style.setProperty('--lean', l); el.style.setProperty('--drag-x', x); el.style.setProperty('--drag-y', y); }
}

function drawFrame() {
  if (resizeCanvas()) { clampCam(); layoutHand(); }
  const eg = state.earthDrag; // keep the preview under the cursor while the camera moves
  if (eg?.over) updateCoords({ clientX: eg.x, clientY: eg.y });
  try {
    ctx.begin?.();
    draw({ ctx, data, state, terrainCvs, worldSz, cam, viewW, viewH, dragCard, mouse, paused, lastErr, selBldgId: selectedBldgId ?? rangeBldgId, rally: { selId: selectedBldgId ?? rangeBldgId, dragId: rallyDrag?.active ? rallyDrag.id : null, flash: rallyFlash } });
    ctx.flush?.();
  } catch (err) {
    if (!lastErr) { lastErr = String(err?.message || err); console.error(err); }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = 'rgba(127,29,29,0.92)'; ctx.fillRect(16, 16, 560, 30);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 12px monospace'; ctx.textAlign = 'left';
    ctx.fillText('DRAW ERR: ' + lastErr, 24, 35); ctx.flush?.();
  }
}

// Holding a gem suppresses the normal mouse events, so right-drag panning is handled here
let heldPan = null;
function panWhileHeld(ev) {
  if (ev.pointerType !== 'mouse' || !(ev.buttons & 2)) { heldPan = null; return; }
  if (heldPan) {
    cam.x -= (ev.clientX - heldPan.x) / cam.zoom; cam.y -= (ev.clientY - heldPan.y) / cam.zoom;
    clampCam(); recentreHand();
  }
  heldPan = { x: ev.clientX, y: ev.clientY };
}
// with the right button still down, letting go of the left arrives as a move, not a pointerup
const leftReleased = ev => ev.pointerType === 'mouse' && !(ev.buttons & 1);
const noMenu = ev => ev.preventDefault();

let earthSig = '', earthRot = 0, earthHeld = null;
function earthIcon(kind) {
  const img = new Image();
  img.draggable = false; img.alt = `${kind} gem`;
  img.onerror = () => {
    const s = document.createElement('span');
    s.className = 'earth-fallback'; s.textContent = kind === 'raise' ? '▲' : '▼';
    s.style.color = kind === 'raise' ? '#4ade80' : '#b366ff';
    img.replaceWith(s);
  };
  img.src = `assets/${kind}gem.png`;
  return img;
}
function renderEarth() {
  const gems = state.earth?.[state.myId] || [], sig = JSON.stringify([gems, earthHeld]);
  if (sig === earthSig) return;
  earthSig = sig;
  document.getElementById('earth-row').replaceChildren(...gems.map((kind, idx) => {
    const el = document.createElement('div'), wrap = document.createElement('i');
    el.className = idx === earthHeld ? 'gem-stack held' : 'gem-stack';
    el.title = `${kind === 'raise' ? 'Raise' : 'Crater'} gem: drag onto the map, Space rotates`;
    wrap.appendChild(earthIcon(kind)); el.appendChild(wrap);
    el.onpointerdown = e => dragEarth(e, kind, idx);
    return el;
  }));
}
function glideEarth(from, to) {
  const els = document.getElementById('earth-row').children;
  const step = from < to ? 1 : -1;
  for (let i = from; i !== to; i += step) els[i]?.animate(
    [{ transform:`translateX(${step * 56}px)` }, { transform:'translateX(0px)' }],
    { duration:GLIDE_MS, easing:'cubic-bezier(0.33, 1, 0.68, 1)', composite:'add' });
}
function dragEarth(e, kind, idx) {
  if (e.button !== 0 || state.over || state.earthDrag) return;
  e.preventDefault();
  const id = e.pointerId, drag = state.earthDrag = { kind, rot: earthRot, over: false, hint: tipsEnabled && rotateHintCount++ < 25 }; // same limit as buildings
  const ghost = document.createElement('div');
  ghost.className = 'gem-ghost earth-ghost'; ghost.appendChild(earthIcon(kind));
  document.body.appendChild(ghost);
  const move = ev => {
    if (ev.pointerId !== id) return;
    panWhileHeld(ev);
    ghost.style.left = `${ev.clientX}px`; ghost.style.top = `${ev.clientY}px`;
    drag.x = ev.clientX; drag.y = ev.clientY;
    const row = document.getElementById('earth-row'), r = row.getBoundingClientRect();
    const onTray = ev.clientX >= r.left - 8 * uiScale && ev.clientX <= r.right + 8 * uiScale && ev.clientY >= r.top - 8 * uiScale && ev.clientY <= r.bottom + 8 * uiScale;
    drag.over = !onTray && document.elementFromPoint(ev.clientX, ev.clientY) === cvs;
    if (drag.over) updateCoords(ev);
    if (earthHeld !== null && ev.clientX >= r.left - 40 * uiScale && ev.clientX <= r.right + 20 * uiScale && ev.clientY >= r.top - 40 * uiScale && ev.clientY <= r.bottom + 40 * uiScale) {
      const from = earthHeld, to = Math.max(0, Math.min(row.children.length - 1, Math.floor((ev.clientX - r.left + 4 * uiScale) / (56 * uiScale))));
      if (moveEarth(state, state.myId, from, to)) {
        earthHeld = to; renderEarth(); glideEarth(from, to);
      }
    }
  };
  const tap = ev => { if (ev.pointerId !== id) drag.rot ^= 1; }; // second finger rotates
  const track = ev => { if (ev.pointerId === id && leftReleased(ev)) end(ev); else move(ev); };
  const end = ev => {
    if (ev.pointerId !== id) return;
    move(ev);
    for (const [t, f] of [['pointermove', track], ['pointerdown', tap], ['pointerup', end], ['pointercancel', end], ['contextmenu', noMenu]]) window.removeEventListener(t, f);
    heldPan = null;
    ghost.remove();
    const at = earthHeld;
    earthHeld = null; earthRot = drag.rot; state.earthDrag = null; renderEarth();
    if (state.pvpMode === 'guest' && at !== idx) window.NET.send({ type:'EARTH_ORDER', from:idx, to:at });
    if (ev.type === 'pointercancel' || state.over || !drag.over) return;
    if (state.pvpMode === 'guest') window.NET.send({ type:'EARTH', kind, idx:at, rot:drag.rot, wx:Math.round(mouse.wx), wy:Math.round(mouse.wy) });
    else castEarth(state, state.myId, kind, mouse.wx, mouse.wy, drag.rot, at);
    renderEarth();
  };
  earthHeld = idx; renderEarth();
  for (const [t, f] of [['pointermove', track], ['pointerdown', tap], ['pointerup', end], ['pointercancel', end], ['contextmenu', noMenu]]) window.addEventListener(t, f);
  move(e);
}

let gemSig = '', gemHeld = null, floatId = null;
function gemIcon(type) {
  const img = new Image();
  img.draggable = false; img.alt = `${type} gem`;
  img.onerror = () => {
    const dot = document.createElement('span');
    dot.className = 'gem-fallback'; dot.style.background = RES_INFO[`${type}shard`][1];
    img.replaceWith(dot);
  };
  img.src = `assets/${type}gem.png`;
  return img;
}
// the overflowed gem, hovering over the tray until it casts
function renderFloat() {
  const float = state.gemFloat?.[state.myId], id = float?.id ?? null;
  if (id === floatId) return;
  floatId = id;
  const box = document.getElementById('gem-float');
  if (!float) return box.replaceChildren();
  const wrap = document.createElement('i');
  wrap.appendChild(gemIcon(float.t));
  box.replaceChildren(wrap);
}
function renderGems() {
  renderFloat();
  const stacks = state.gems?.[state.myId] || [];
  const sig = JSON.stringify([stacks, gemHeld]);
  if (sig === gemSig) return;
  gemSig = sig;
  document.getElementById('gem-row').replaceChildren(...stacks.map(({ t, n }, idx) => {
    const el = document.createElement('div');
    el.className = idx === gemHeld ? 'gem-stack held' : 'gem-stack';
    el.title = `${data.CARDS[data.GEM_CARDS[t]]?.name || t + ' gem'}: drag onto the map`;
    for (let i = 0; i < n; i++) {
      const icon = gemIcon(t), wrap = document.createElement('i');
      wrap.appendChild(icon); el.appendChild(wrap);
    }
    el.onpointerdown = e => dragGem(e, t, idx);
    return el;
  }));
}
function glideGems(from, to) {
  const els = document.getElementById('gem-row').children;
  const step = from < to ? 1 : -1;
  for (let i = from; i !== to; i += step) els[i]?.animate(
    [{ transform:`translateX(${step * 56}px)` }, { transform:'translateX(0px)' }],
    { duration:GLIDE_MS, easing:'cubic-bezier(0.33, 1, 0.68, 1)', composite:'add' });
}
function dragGem(e, type, start) {
  if (e.button !== 0 || state.over) return;
  e.preventDefault();
  const ghost = document.createElement('div');
  ghost.className = 'gem-ghost'; ghost.appendChild(gemIcon(type));
  document.body.appendChild(ghost);
  const move = ev => {
    panWhileHeld(ev);
    ghost.style.left = `${ev.clientX}px`; ghost.style.top = `${ev.clientY}px`;
    if (gemHeld === null) return;
    const row = document.getElementById('gem-row'), r = row.getBoundingClientRect();
    if (ev.clientX < r.left - 40 * uiScale || ev.clientX > r.right + 60 * uiScale || ev.clientY < r.top - 40 * uiScale || ev.clientY > r.bottom + 40 * uiScale) return;
    const from = gemHeld, to = Math.max(0, Math.min(row.children.length - 1, Math.floor((ev.clientX - r.left + 4 * uiScale) / (56 * uiScale))));
    if (!moveGem(state, state.myId, from, to)) return;
    gemHeld = to; renderGems(); glideGems(from, to);
  };
  const track = ev => { if (leftReleased(ev)) end(ev); else move(ev); };
  const end = ev => {
    window.removeEventListener('contextmenu', noMenu);
    heldPan = null;
    window.removeEventListener('pointermove', track);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    ghost.remove();
    const row = document.getElementById('gem-row'), r = row.getBoundingClientRect();
    const onTray = ev.clientX >= r.left - 8 * uiScale && ev.clientX <= r.right + 8 * uiScale && ev.clientY >= r.top - 8 * uiScale && ev.clientY <= r.bottom + 8 * uiScale;
    const at = gemHeld;
    gemHeld = null; state.gemDrag = false; gemSig = ''; renderGems();
    if (state.pvpMode === 'guest' && at !== start) window.NET.send({ type:'GEM_ORDER', from:start, to:at });
    if (ev.type === 'pointercancel' || state.over || onTray || document.elementFromPoint(ev.clientX, ev.clientY) !== cvs) return;
    updateCoords(ev);
    if (state.pvpMode === 'guest') window.NET.send({ type:'GEM', gem:type, idx:at, wx:Math.round(mouse.wx), wy:Math.round(mouse.wy) });
    else castGem(data, state, ui, state.myId, type, mouse.wx, mouse.wy, at);
    renderGems();
  };
  move(e);
  gemHeld = start; state.gemDrag = true; renderGems();
  window.addEventListener('contextmenu', noMenu);
  window.addEventListener('pointermove', track);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

let last = performance.now(), uiT = 0;
function loop(now) {
  requestAnimationFrame(loop);
  if (!state) return;
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  tickFrame(dt); drawFrame(); swayHand(dt);
  if ((uiT += dt) > 0.12) {
    uiT = 0;
    const myId = state.myId, ps = state.p[myId];
    let topChanged = false;
    const setShow = (el, show) => {
      const next = show ? '' : 'none';
      if (el.style.display !== next) { el.style.display = next; topChanged = true; }
    };
    document.getElementById('u-g').textContent = Math.floor(state.gold[myId]);
    const wh = state.wheat[myId], whi = state.wheatInc[myId], pwEl = document.getElementById('pill-wheat');
    if (pwEl) { setShow(pwEl, wh > 0 || whi > 0); document.getElementById('u-wh').textContent = Math.floor(wh); }
    const st = state.stone[myId], sti = state.stoneInc[myId], psEl = document.getElementById('pill-stone');
    if (psEl) { setShow(psEl, st > 0 || sti > 0); document.getElementById('u-st').textContent = Math.floor(st); }
    for (const [key, have, rate] of [
      ['food', state.food?.[myId] || 0, state.foodInc?.[myId] || 0],
      ['gem', state.gem?.[myId] || 0, state.gemInc?.[myId] || 0],
      ['faith', state.faith?.[myId] || 0, state.faithInc?.[myId] || 0],
      ['steel', state.steel?.[myId] || 0, state.steelInc?.[myId] || 0],
      ...['fireshard', 'iceshard', 'lightningshard', 'watershard'].map(k => [k, state[k]?.[myId] || 0, state[`${k}Inc`]?.[myId] || 0])
    ]) {
      const el = document.getElementById(`pill-${key}`); if (!el) continue;
      setShow(el, have > 0 || rate > 0);
      document.getElementById(`u-${key}`).textContent = Math.floor(have);
    }
    for (const el of document.querySelectorAll('.faith-dmg')) {
      const c = data.CARDS[el.dataset.cid];
      if (c) el.textContent = scaleDmgLabel(state, myId, parseSpellEffects(c));
    }
    gemPopup(ps);
    renderGems();
    renderEarth();
    const lb = state.lumber[myId], lbi = state.lumberInc?.[myId] || 0, plEl = document.getElementById('pill-lumber');
    if (plEl) {
      setShow(plEl, lb > 0 || lbi > 0);
      document.getElementById('u-lb').textContent = Math.floor(lb);
    }
    if (hoveredPill && document.getElementById('tip').style.display === 'block') {
      document.getElementById('tip').innerHTML = pillTooltipHtml(hoveredPill);
    }
    renderTut();
    document.getElementById('u-pop').textContent = state.units.filter(u => u.owner === myId).length;
    const curDeck = state.pvpMode === 'guest' ? (ps.drawCount ?? 15) : ps.drawPile.length;
    document.getElementById('u-deck').textContent = curDeck;
    document.getElementById('u-disc').textContent = state.pvpMode === 'guest' ? (ps.discCount ?? 0) : ps.discardPile.length;
    renderDeckPile(curDeck);
    if (state.gameMode === 'defense' && state.td) {
      const td = state.td, waveEl = document.getElementById('u-wave');
      if (td.phase === 'active') waveEl.textContent = `Wave ${td.wave} • ${Math.ceil(td.phaseTimer)}s`;
      else if (td.phase === 'cleanup') waveEl.textContent = `Wave ${td.wave} • Clear (${state.units.filter(u => u.isWave && !u.campWorker).length} mobs)`;
      else if (td.phase === 'retreat') waveEl.textContent = `Wave ${td.wave} • Retreat ${Math.ceil(td.phaseTimer)}s`;
      else waveEl.textContent = `Wave ${td.wave} Clear • Rest ${Math.ceil(td.phaseTimer)}s`;
    }
    document.getElementById('u-kg').textContent = `${state.kingdom?.[myId] || 0}${state.peaceful[myId] ? ' 🕊' : ''}`;
    let empSig = 0;
    for (const u of state.units) if (u.owner === myId && u.hp > 0) {
      const ud = unitDef(data, u);
      if (ud) empSig += (ud.empowergems === true ? 20 : (ud.empowergems || 0)) + (ud.empowerarrows === true ? 20 : (ud.empowerarrows || 0)) * 1000;
    }
    if (state._empSig === undefined) state._empSig = empSig;
    else if (empSig !== state._empSig) { state._empSig = empSig; renderHUD(); }
    document.getElementById('shop-gold').textContent = `(${Math.floor(state.gold[myId])}g)`;
    const rCost = getRerollCost(ps), rrBtn = document.getElementById('b-reroll');
    if (rrBtn) { rrBtn.textContent = `Reroll (${rCost}g)`; rrBtn.style.opacity = state.gold[myId] >= rCost ? '1' : '0.45'; }
    document.getElementById('draw-bar').style.width = `${Math.min(100, (ps.drawTimer / DRAW_INT) * 100)}%`;
    if (shopOpen) {
      const sc = document.getElementById('shop-row').children;
      ps.shop.forEach((id, i) => { if (!sc[i] || !data.CARDS[id]) return; const poor = state.gold[myId] < shopPrice(data, ps, i); for (const el of sc[i].children) el.classList.toggle('dim', poor); });
    }
    refreshBldgPanel();
    if (topChanged) updateTopInset();
  }
}

setInterval(() => {
  if (document.hidden && state?.pvpMode === 'host' && !state.over) {
    const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000);
    last = now; tickFrame(dt);
  }
}, 50);

const loadingEl = document.createElement('div');
loadingEl.innerHTML = '<div>LOADING...</div><div style="width:260px;height:18px;padding:2px;border:2px solid #3A5285;background:#090E1A;box-shadow:4px 4px 0 #000"><div id="loadingBar" style="height:100%;background:#3b82f6;box-shadow:inset 0 3px 0 #93c5fd;transform-origin:left"></div></div>';
loadingEl.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;flex-direction:column;gap:14px;align-items:center;justify-content:center;background:#070B14;color:#f5c451;font:700 24px 'Silkscreen', monospace";
// not tied to real progress; it eases toward full while the game loads
loadingEl.querySelector('#loadingBar').animate([{ transform:'scaleX(0.05)' }, { transform:'scaleX(0.95)' }], { duration:1200, easing:'ease-out', fill:'forwards' });
document.body.appendChild(loadingEl);

loadGameData()
  .then(async (loaded) => {
    await Promise.all([window.ART.terrainReady, cosmeticReady]);
    data = loaded; initGame(null, null, 'skirmish'); last = performance.now(); requestAnimationFrame(loop);
    requestAnimationFrame(() => loadingEl.remove());
  })
  .catch((err) => {
    loadingEl.remove();
    console.error(err);
    document.getElementById('otitle').textContent = 'STARTUP ERROR';
    document.getElementById('otitle').style.color = '#fb7185';
    document.getElementById('omsg').textContent = String(err?.message || err);
    document.getElementById('overlay').style.display = 'flex';
  });
