// art.js — 3D Cubed Height Terrain, Pre-Baked Elevated Block Atlases, Shared Sprite Atlases & Chunked Cache
window.ART = (() => {
  const ISO_W = 28, ISO_H = 14, ELEV_PX = 19;
  let COLS = 370, ROWS = 244, OX = ROWS * (ISO_W / 2), OY = 70;
  let LOCAL_OWNER = 1;
  const THEMED_BUILDINGS = new Set(['barracks', 'watchtower', 'mine', 'quarry', 'yourhouse', 'clockwork', 'wall']);
  let playerStyles = { 1: '', 2: '' }, onSpriteLoad = null;

  const TERRAIN_KEYS = [
    'grass1','grass2','grass3','grass4','road1','road2','water1','water2',
    'rock1','rock2','tree1','tree2','ruin1','ruin2',
    'goldvein'
  ];
  const KEYS = [
    ...TERRAIN_KEYS,
    'militia','crossbow','knight','catapult','assassin','colossus','wyvern','paladin','ranger','eclipse',
    'airship','blacksmith','farmer','miner','deer','bear','dryad','treant','slime','wizard','ghost','shadowdragon',
    'farm','mine','quarry','windmill','wall','barracks','range','stable','siegeworks','airship_yard',
    'forge','clockwork','watchtower','shrine','estate','spire','maptower','sanctum','monolith','midas','chest',
    'crystal','portal','wizardhome','hauntedtree','barrage','banner','repair','frost_nova','chronomancer','pot_of_greed','change',
    'gold','wheat','stone','lumber','charge','apple','gem','faith','steel','fireshard','iceshard','lightningshard','watershard'
  ];

  const IMG = {}, MASK_CACHE = {}, OUTLINE_CACHE = {}, MIP_CACHE = {};
  const chunkCache = new Map(), staleChunks = new Map();
  const CHUNK_TILES = 20, CHUNK_SCALE = 2, CHUNK_PAD = 72, MIN_CHUNKS = 220;
  const EDGE_DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  let maxChunks = MIN_CHUNKS;
  let lastTerrain = null, curHeights = null, curDepths = null, rebuildTimer = null;
  let terrainLoadVer = 0, spriteVer = 0, poolVer = -1, cachedPools = null, onDropCanvas = null, SHADOW_CVS = null, FREEZE_CVS = null;

  function makeAtlas(size = 2048, smooth = true) {
    const cvs = document.createElement('canvas');
    cvs.width = size; cvs.height = size;
    cvs._v = 1; cvs._pin = true;
    const g = cvs.getContext('2d');
    g.imageSmoothingEnabled = smooth;
    if (smooth) g.imageSmoothingQuality = 'high';
    return { cvs, g, size, smooth, x: 2, y: 2, rowH: 0, entries: new Map(), full: false };
  }

  const UNIT_ATLAS = makeAtlas(2048, false);
  const SMOOTH_ATLAS = makeAtlas(2048, true);

  function packAtlas(atlas, key, src, w, h, pad = 2) {
    const hit = atlas.entries.get(key);
    if (hit) return hit;
    if (atlas.full || w <= 0 || h <= 0 || w + pad * 2 > atlas.size || h + pad * 2 > atlas.size) return null;
    if (atlas.x + w + pad > atlas.size) {
      atlas.x = pad;
      atlas.y += atlas.rowH + pad;
      atlas.rowH = 0;
    }
    if (atlas.y + h + pad > atlas.size) {
      atlas.full = true;
      return null;
    }
    const sx = atlas.x, sy = atlas.y;
    atlas.g.drawImage(src, 0, 0, src.naturalWidth || src.width, src.naturalHeight || src.height, sx, sy, w, h);
    atlas.cvs._v++;
    const slot = { cvs: atlas.cvs, sx, sy, sw: w, sh: h };
    atlas.entries.set(key, slot);
    atlas.x += w + pad;
    if (h > atlas.rowH) atlas.rowH = h;
    return slot;
  }

  function setTextureDropper(fn) { onDropCanvas = fn; }

  function dropChunkTextures(ch) {
    if (!ch || !onDropCanvas) return;
    if (ch.cvs) onDropCanvas(ch.cvs);
    if (ch.elevCvs) onDropCanvas(ch.elevCvs);
  }

  function clearChunks() {
    for (const ch of chunkCache.values()) dropChunkTextures(ch);
    chunkCache.clear();
    for (const ch of staleChunks.values()) dropChunkTextures(ch);
    staleChunks.clear();
  }

  function scheduleRebuild() {
    if (!lastTerrain) return;
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      rebuildTimer = null;
      // keep the old picture on screen while chunks repaint a few per frame
      for (const [key, ch] of chunkCache) {
        if (!ch.empty && !staleChunks.has(key)) staleChunks.set(key, ch);
        else dropChunkTextures(ch);
      }
      chunkCache.clear();
    }, 180);
  }

  const TERRAIN_SET = new Set(TERRAIN_KEYS);
  function ensureSprite(k) {
    if (!k) return null;
    if (IMG[k]) return IMG[k];
    const im = new Image(); im.ok = false;
    im.onload = () => {
      im.ok = im.naturalWidth > 0;
      spriteVer++;
      if (im.ok && TERRAIN_SET.has(k)) { terrainLoadVer++; scheduleRebuild(); }
      else if (im.ok && onSpriteLoad) onSpriteLoad(k);
    };
    im.src = `assets/${k}.png`;
    IMG[k] = im;
    return im;
  }

  function styleForOwner(owner) {
    return (owner === 1 || owner === 2) ? (playerStyles[owner] || '') : '';
  }

  function resolveSpriteKey(k, owner = LOCAL_OWNER) {
    const affix = styleForOwner(owner);
    if (affix && THEMED_BUILDINGS.has(k)) {
      const tk = `${k}${affix}`;
      const im = ensureSprite(tk);
      if (im && im.ok) return tk;
    }
    return k;
  }

  function setSpriteLoadHandler(fn) { onSpriteLoad = fn; }

  function setBuildingStyle(affix, owner = LOCAL_OWNER) {
    const next = affix ? String(affix) : '';
    if ((playerStyles[owner] || '') === next) return;
    playerStyles[owner] = next;
    if (owner === LOCAL_OWNER) spriteVer++;
    if (next) {
      for (const k of THEMED_BUILDINGS) ensureSprite(`${k}${next}`);
    }
  }

  function setPlayerStyles(map) {
    for (const ow of [1, 2]) setBuildingStyle(map?.[ow] || '', ow);
  }

  function registerSprites(list) {
    if (!Array.isArray(list)) return;
    for (const k of list) if (k) ensureSprite(String(k).trim());
  }

  for (const k of KEYS) ensureSprite(k);
  // resolves once every terrain image has loaded or failed, or after 4 seconds
  const terrainReady = Promise.race([
    Promise.all(TERRAIN_KEYS.map(k => new Promise(done => {
      if (IMG[k].complete) return done();
      IMG[k].addEventListener('load', done);
      IMG[k].addEventListener('error', done);
    }))),
    new Promise(done => setTimeout(done, 4000))
  ]);
  const hasImg = k => { const im = ensureSprite(k); return !!(im && im.ok); };
  const getIcon = k => hasImg(k) ? IMG[k] : null;
  const getSpriteVer = () => spriteVer;

  function getTerrainPools() {
    if (cachedPools && poolVer === terrainLoadVer) return cachedPools;
    poolVer = terrainLoadVer;
    const grassPool = ['grass1','grass1','grass2','grass3','grass4'].filter(hasImg);
    const roadPool = ['road1','road1','road2'].filter(hasImg);
    const waterPool = ['water1','water1','water2'].filter(hasImg);
    cachedPools = { hasGrass: grassPool.length > 0, grassPool, roadPool, waterPool };
    return cachedPools;
  }

  function getShadowSprite() {
    if (SHADOW_CVS) return SHADOW_CVS;
    const c = document.createElement('canvas');
    c.width = 48; c.height = 24;
    const sg = c.getContext('2d');
    sg.fillStyle = '#080e10';
    sg.beginPath();
    sg.ellipse(24, 12, 22, 10, 0, 0, Math.PI * 2);
    sg.fill();
    SHADOW_CVS = c;
    return c;
  }

  function getShadowSlot() {
    return packAtlas(SMOOTH_ATLAS, '_shadow_', getShadowSprite(), 48, 24, 2);
  }

  function getFreezeSprite() {
    if (FREEZE_CVS) return FREEZE_CVS;
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const fg = c.getContext('2d');
    const cube = (cx, by, w, z) => {
      const h = w * 0.5;
      fg.fillStyle = 'rgba(127, 251, 255, 0.42)';
      fg.beginPath(); fg.moveTo(cx - w, by - h); fg.lineTo(cx, by); fg.lineTo(cx, by - z); fg.lineTo(cx - w, by - h - z); fg.closePath(); fg.fill();
      fg.fillStyle = 'rgba(56, 214, 228, 0.50)';
      fg.beginPath(); fg.moveTo(cx, by); fg.lineTo(cx + w, by - h); fg.lineTo(cx + w, by - h - z); fg.lineTo(cx, by - z); fg.closePath(); fg.fill();
      fg.fillStyle = 'rgba(210, 254, 255, 0.56)';
      fg.beginPath(); fg.moveTo(cx, by - h * 2 - z); fg.lineTo(cx + w, by - h - z); fg.lineTo(cx, by - z); fg.lineTo(cx - w, by - h - z); fg.closePath(); fg.fill();
    };
    cube(64, 110, 28, 44);
    cube(36, 115, 12, 19);
    cube(90, 113, 10, 15);
    FREEZE_CVS = c;
    return c;
  }

  function getFreezeSlot() {
    return packAtlas(SMOOTH_ATLAS, '_freeze_', getFreezeSprite(), 128, 128, 2);
  }

  function setLocalOwner(id) {
    if (LOCAL_OWNER === id) return;
    LOCAL_OWNER = id;
    spriteVer++;
  }
  function setHeights(heights, depths = null) { curHeights = heights; curDepths = depths; }

  function getGlowMask(key, owner, isWave = false) {
    if (owner !== 1 && owner !== 2 && !(owner === 3 && isWave)) return null;
    const side = owner === LOCAL_OWNER || (window.CO_OP && owner < 3) ? 1 : 2;
    const ck = `${key}_${side}`;
    if (MASK_CACHE[ck]) return MASK_CACHE[ck];
    const im = ensureSprite(key);
    if (!im || !im.ok) return null;
    const c = document.createElement('canvas');
    c.width = im.naturalWidth; c.height = im.naturalHeight;
    const mg = c.getContext('2d');
    mg.drawImage(im, 0, 0);
    mg.globalCompositeOperation = 'source-in';
    mg.fillStyle = side === 1 ? '#38bdf8' : '#ff4d6d';
    mg.fillRect(0, 0, c.width, c.height);
    MASK_CACHE[ck] = c;
    return c;
  }

  function getBakedUnitSlot(key, im, owner, isWave, dw, dh, smooth = false) {
    if (dw < 1 || dh < 1) return null;
    const side = (owner === 1 || owner === 2 || (owner === 3 && isWave)) ? (owner === LOCAL_OWNER || (window.CO_OP && owner < 3) ? 1 : 2) : 0;
    if (!side) {
      const ck = `${key}_0`;
      const packed = packAtlas(UNIT_ATLAS, ck, im, im.naturalWidth, im.naturalHeight, 1);
      return packed ? { slot: packed, padded: false } : null;
    }
    const ck = `${key}_${side}_${dw}x${dh}${smooth ? '_s' : ''}`;
    const atlasHit = UNIT_ATLAS.entries.get(ck);
    if (atlasHit) return { slot: atlasHit, padded: true };
    if (OUTLINE_CACHE[ck]) return { slot: OUTLINE_CACHE[ck], padded: true };
    const mask = getGlowMask(key, owner, isWave);
    if (!mask) return null;
    const pad = 2, S = smooth ? 4 : 2; // bigger units keep more detail
    const c = document.createElement('canvas');
    c.width = (dw + pad * 2) * S;
    c.height = (dh + pad * 2) * S;
    const mg = c.getContext('2d');
    mg.scale(S, S);
    mg.imageSmoothingEnabled = false; // the outline stays crisp
    mg.globalAlpha = 0.28;
    for (const [ox, oy] of [[-1.1,-1.1],[1.1,-1.1],[-1.1,1.1],[1.1,1.1]]) mg.drawImage(mask, pad + ox, pad + oy, dw, dh);
    mg.globalAlpha = 0.75;
    for (const [ox, oy] of [[-0.6,0],[0.6,0],[0,-0.6],[0,0.6]]) mg.drawImage(mask, pad + ox, pad + oy, dw, dh);
    mg.globalAlpha = 1;
    if (smooth) { mg.imageSmoothingEnabled = true; mg.imageSmoothingQuality = 'high'; }
    mg.drawImage(im, pad, pad, dw, dh);
    const packed = packAtlas(UNIT_ATLAS, ck, c, c.width, c.height, 1);
    if (packed) return { slot: packed, padded: true };
    const fallback = { cvs: c, sx: 0, sy: 0, sw: c.width, sh: c.height };
    OUTLINE_CACHE[ck] = fallback;
    return { slot: fallback, padded: true };
  }

  function getMipSrc(key, im, targetPxW) {
    if (!key || im.naturalWidth <= targetPxW * 2.1) return { src: im, mipKey: key };
    let src = im, level = 0, mipKey = key;
    while (src.width > targetPxW * 2.1 && src.width >= 32 && level < 4) {
      level++;
      const ck = `${key}_m${level}`;
      if (!MIP_CACHE[ck]) {
        const c = document.createElement('canvas');
        c.width = Math.max(16, Math.round(src.width / 2));
        c.height = Math.max(16, Math.round(src.height / 2));
        const mg = c.getContext('2d');
        mg.imageSmoothingEnabled = true;
        mg.imageSmoothingQuality = 'high';
        mg.drawImage(src, 0, 0, c.width, c.height);
        MIP_CACHE[ck] = c;
      }
      src = MIP_CACHE[ck];
      mipKey = ck;
    }
    return { src, mipKey };
  }

  function setGrid(cols, rows) { COLS = cols; ROWS = rows; OX = rows * (ISO_W / 2); OY = 70; }
  function getWorldSize(cols, rows) {
    return { w: (cols + rows) * (ISO_W / 2), h: (cols + rows) * (ISO_H / 2) + OY + 40 };
  }
  function gridToIso(gx, gy) { return { x: OX + (gx - gy) * (ISO_W / 2), y: OY + (gx + gy) * (ISO_H / 2) }; }
  function isoToGrid(ix, iy) {
    const dx = (ix - OX) / (ISO_W / 2), dy = (iy - OY) / (ISO_H / 2);
    return { gx: (dx + dy) / 2, gy: (dy - dx) / 2 };
  }
  function hash(x, y) { const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return n - Math.floor(n); }

  function teamCols(owner, isWave = false) {
    if (owner === LOCAL_OWNER) return { main:'#38bdf8', glow:'#a5f3fc', dark:'#0e7490' };
    if (window.CO_OP && owner < 3) return { main:'#a78bfa', glow:'#ddd6fe', dark:'#5b21b6' };
    if (owner === 1 || owner === 2 || (owner === 3 && isWave)) return { main:'#fb7185', glow:'#fecdd3', dark:'#9f1239' };
    return { main:'#d97706', glow:'#fde68a', dark:'#78350f' };
  }

  function drawIsoPoly(g, gx, gy, w, h, fill, stroke, lw = 1) {
    const n = gridToIso(gx, gy), e = gridToIso(gx + w, gy);
    const s = gridToIso(gx + w, gy + h), wPt = gridToIso(gx, gy + h);
    g.beginPath(); g.moveTo(n.x, n.y); g.lineTo(e.x, e.y); g.lineTo(s.x, s.y); g.lineTo(wPt.x, wPt.y); g.closePath();
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
  }

  function drawIsoBox(g, gx, gy, w, h, zPx, topCol, leftCol, rightCol, strokeCol, rim = true) {
    const n = gridToIso(gx, gy), e = gridToIso(gx + w, gy);
    const s = gridToIso(gx + w, gy + h), wPt = gridToIso(gx, gy + h);
    g.beginPath(); g.moveTo(wPt.x, wPt.y); g.lineTo(s.x, s.y); g.lineTo(s.x, s.y - zPx); g.lineTo(wPt.x, wPt.y - zPx); g.closePath();
    g.fillStyle = leftCol; g.fill(); if (strokeCol) { g.strokeStyle = strokeCol; g.lineWidth = 1; g.stroke(); }
    g.beginPath(); g.moveTo(s.x, s.y); g.lineTo(e.x, e.y); g.lineTo(e.x, e.y - zPx); g.lineTo(s.x, s.y - zPx); g.closePath();
    g.fillStyle = rightCol; g.fill(); if (strokeCol) { g.strokeStyle = strokeCol; g.stroke(); }
    g.beginPath(); g.moveTo(n.x, n.y - zPx); g.lineTo(e.x, e.y - zPx); g.lineTo(s.x, s.y - zPx); g.lineTo(wPt.x, wPt.y - zPx); g.closePath();
    g.fillStyle = topCol; g.fill(); if (strokeCol) { g.strokeStyle = strokeCol; g.stroke(); }
    if (rim) { g.strokeStyle = 'rgba(232,250,236,0.7)'; g.lineWidth = 0.75; g.stroke(); }
  }

  function drawIsoEllipse(g, gx, gy, radTiles, fill, stroke) {
    const p = gridToIso(gx, gy);
    g.beginPath(); g.ellipse(p.x, p.y, radTiles * (ISO_W * 0.7), radTiles * (ISO_H * 0.7), 0, 0, Math.PI * 2);
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1.5; g.stroke(); }
  }

  function drawImgResampled(g, im, dx, dy, dw, dh, key = null, ctxScale = 1, useAtlas = false) {
    const { src, mipKey } = getMipSrc(key, im, dw * ctxScale);
    if (useAtlas && mipKey) {
      const sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height;
      const slot = packAtlas(SMOOTH_ATLAS, mipKey, src, sw, sh, 2);
      if (slot) {
        if (!g.imageSmoothingEnabled) {
          g.imageSmoothingEnabled = true;
          g.drawImage(slot.cvs, slot.sx, slot.sy, slot.sw, slot.sh, dx, dy, dw, dh);
          g.imageSmoothingEnabled = false;
        } else {
          g.drawImage(slot.cvs, slot.sx, slot.sy, slot.sw, slot.sh, dx, dy, dw, dh);
        }
        return;
      }
    }
    if (!g.imageSmoothingEnabled) {
      g.imageSmoothingEnabled = true;
      g.drawImage(src, dx, dy, dw, dh);
      g.imageSmoothingEnabled = false;
    } else {
      g.drawImage(src, dx, dy, dw, dh);
    }
  }

  function drawGroundTile(g, key, gx, gy, span, ctxScale = 1, yOff = 0) {
    const im = IMG[key];
    const nPt = gridToIso(gx, gy), p = gridToIso(gx + span / 2, gy + span / 2);
    const w = span * ISO_W + 0.8, h = w * (im.naturalHeight / im.naturalWidth);
    drawImgResampled(g, im, p.x - w / 2, nPt.y + yOff, w, h, key, ctxScale, false);
  }

  const PROP_WEIGHTS = ['rock1','rock1','rock2','rock2','tree1','tree1','tree2','ruin1','ruin2'];

  function buildProps(cols, rows, land, rocks) {
    setGrid(cols, rows);
    const props = [];
    for (let r = 0; r < rows; r += 2) {
      for (let col = 0; col < cols; col += 2) {
        const subs = [[col, r], [col + 1, r], [col, r + 1], [col + 1, r + 1]]
          .filter(([x, y]) => x < cols && y < rows && land[y][x] && rocks[y][x]);
        if (subs.length < 2) continue;
        const pk = PROP_WEIGHTS[Math.floor(hash(col * 7 + 11, r * 13 + 3) * PROP_WEIGHTS.length)];
        const p = gridToIso(col + 1, r + 1), sPt = gridToIso(col + 2, r + 2);
        props.push({ col, r, pk, subs, ix: p.x, iy: p.y, sy: sPt.y });
      }
    }
    return props;
  }

  function drawProp(g, pr, zoom = 1.85) {
    if (hasImg(pr.pk)) {
      const im = IMG[pr.pk];
      const w = 2 * ISO_W * 1.12, h = w * (im.naturalHeight / im.naturalWidth);
      drawImgResampled(g, im, pr.ix - w / 2, pr.sy - h + 3, w, h, pr.pk, zoom, true);
    } else if (pr.pk && pr.pk.startsWith('tree')) {
      drawIsoBox(g, pr.col + 0.65, pr.r + 0.65, 0.7, 0.7, 10, '#78350f', '#451a03', '#5c280a', '#290f02');
      drawIsoBox(g, pr.col + 0.25, pr.r + 0.25, 1.5, 1.5, 14, '#22c55e', '#15803d', '#166534', '#052e16');
      g.save(); g.translate(0, -14);
      drawIsoBox(g, pr.col + 0.45, pr.r + 0.45, 1.1, 1.1, 8, '#4ade80', '#16a34a', '#15803d', '#052e16');
      g.restore();
    } else {
      for (const [rx, ry] of pr.subs) {
        const h = hash(rx, ry), p = gridToIso(rx + 0.5, ry + 0.5), z = 8 + Math.floor(h * 7);
        drawIsoBox(g, rx + 0.06, ry + 0.06, 0.88, 0.88, z, pr.pk?.startsWith('ruin') ? '#94a3b8' : '#4c6a6b', '#2d3f4f', '#3b5163', '#1d2936');
        g.fillStyle = pr.pk?.startsWith('ruin') ? '#cbd5e1' : '#4d8262';
        g.fillRect(Math.round(p.x - 5), Math.round(p.y - z - 2), 10, 3);
      }
    }
  }

  const laneYs = [52, 122, 192], roadXs = [38, 75, 118, 152, 185, 218, 252, 295, 332];
  function isRoadTile(cols, rows, land, rocks, water, gx, gy) {
    if (gx < 0 || gx >= cols || gy < 0 || gy >= rows || !land[gy][gx] || rocks[gy][gx] || water[gy][gx]) return false;
    for (const ly of laneYs) if (Math.abs(gy - ly) <= 2 && gx >= 36 && gx <= 334) return true;
    for (const rx of roadXs) if (Math.abs(gx - rx) <= 2 && gy >= 50 && gy <= 194) return true;
    return false;
  }

  function isRoadAt(t, gx, gy) {
    const { cols, rows, land, rocks, water, roads } = t;
    if (gx < 0 || gx >= cols || gy < 0 || gy >= rows || !land[gy][gx] || rocks[gy][gx] || water[gy][gx]) return false;
    if (roads) return !!roads[gy]?.[gx];
    return isRoadTile(cols, rows, land, rocks, water, gx, gy);
  }

  function drawCubeWalls(g, gx, gy, span, topYOff, wallH, isWaterEdge) {
    if (wallH <= 0) return null;
    const e = gridToIso(gx + span, gy), s = gridToIso(gx + span, gy + span), wPt = gridToIso(gx, gy + span);
    const ty = topYOff;
    const drawLeft = (colL, colEdge, lipCol) => {
      g.beginPath();
      g.moveTo(wPt.x, wPt.y + ty); g.lineTo(s.x, s.y + ty);
      g.lineTo(s.x, s.y + ty + wallH); g.lineTo(wPt.x, wPt.y + ty + wallH);
      g.closePath();
      g.fillStyle = colL; g.fill();
      g.strokeStyle = colL; g.lineWidth = 1; g.stroke();
      if (lipCol && wallH >= 6) {
        g.fillStyle = lipCol;
        g.beginPath();
        g.moveTo(wPt.x, wPt.y + ty); g.lineTo(s.x, s.y + ty);
        g.lineTo(s.x, s.y + ty + 3.5); g.lineTo(wPt.x, wPt.y + ty + 3.5);
        g.closePath(); g.fill(); g.strokeStyle = lipCol; g.stroke();
      }
    };
    const drawRight = (colR, colEdge, lipCol) => {
      g.beginPath();
      g.moveTo(s.x, s.y + ty); g.lineTo(e.x, e.y + ty);
      g.lineTo(e.x, e.y + ty + wallH); g.lineTo(s.x, s.y + ty + wallH);
      g.closePath();
      g.fillStyle = colR; g.fill();
      g.strokeStyle = colR; g.lineWidth = 1; g.stroke();
      if (lipCol && wallH >= 6) {
        g.fillStyle = lipCol;
        g.beginPath();
        g.moveTo(s.x, s.y + ty); g.lineTo(e.x, e.y + ty);
        g.lineTo(e.x, e.y + ty + 3.5); g.lineTo(s.x, s.y + ty + 3.5);
        g.closePath(); g.fill(); g.strokeStyle = lipCol; g.stroke();
      }
    };
    return { drawLeft, drawRight };
  }

  const VOID_LINE = '#ffffff', VOID_LINE_W = 1;
  const WALL_LINE = 'rgba(0,0,0,0.7)', WALL_LINE_W = 1;
  function wallLine(g, ax, ay, bx, by) {
    g.strokeStyle = WALL_LINE; g.lineWidth = WALL_LINE_W;
    g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
  }
  function voidLine(g, ax, ay, bx, by) {
    g.strokeStyle = VOID_LINE; g.lineWidth = VOID_LINE_W;
    g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
  }

  function paintBlockSurface(g, t, col, r, span, ctxScale, yOff) {
    const { cols, rows, land, rocks, water } = t;
    const { hasGrass, grassPool, roadPool, waterPool } = getTerrainPools();

    const subs = [];
    for (let dy = 0; dy < span; dy++) for (let dx = 0; dx < span; dx++) {
      const sx = col + dx, sy = r + dy;
      if (sx < cols && sy < rows && land[sy][sx]) subs.push([sx, sy]);
    }
    if (!subs.length) return false;

    const bz = curHeights?.[r]?.[col] ?? 2;
    const elevTint = bz > 2
      ? `rgba(190,255,240,${Math.min(0.10, (bz - 2) * 0.01)})`
      : (bz < 2 ? `rgba(0,0,0,${Math.min(0.06, (2 - bz) * 0.015)})` : null);

    if (yOff) { g.save(); g.translate(0, yOff); }
    for (const [sx, sy] of subs) {
      const sh = hash(sx, sy), p = gridToIso(sx + 0.5, sy + 0.5);
      if (water[sy][sx]) {
        if (waterPool.length) drawGroundTile(g, waterPool[Math.floor(sh * waterPool.length)], sx, sy, 1, ctxScale, 0);
        else drawIsoPoly(g, sx, sy, 1, 1, sh < 0.5 ? '#236470' : '#29727f', 'rgba(103,232,249,0.12)', 1);
      } else if (isRoadAt(t, sx, sy)) {
        if (roadPool.length) drawGroundTile(g, roadPool[Math.floor(sh * roadPool.length)], sx, sy, 1, ctxScale, 0);
        else drawIsoPoly(g, sx, sy, 1, 1, sh < 0.5 ? '#545a4d' : '#5e6354', null);
      } else if (hasGrass) {
        drawGroundTile(g, grassPool[Math.floor(sh * grassPool.length)], sx, sy, 1, ctxScale, 0);
      } else {
        drawIsoPoly(g, sx, sy, 1, 1, sh < 0.33 ? '#2c5343' : (sh < 0.66 ? '#325d4b' : '#386652'), 'rgba(255,255,255,0.025)', 1);
        if (sh > 0.88) { g.fillStyle = sh > 0.95 ? '#f9a8d4' : '#fef08a'; g.fillRect(Math.round(p.x), Math.round(p.y), 2, 2); }
      }
      if (elevTint) drawIsoPoly(g, sx, sy, 1, 1, elevTint, null);
      if (!water[sy][sx]) drawIsoPoly(g, sx + 0.14, sy + 0.14, 0.72, 0.72, 'rgba(153, 208, 255, 0.05)', 'rgba(153, 208, 255, 0.16)', 0.75);
      if (rocks[sy][sx]) drawIsoPoly(g, sx, sy, 1, 1, 'rgba(28,44,44,0.45)', null);
    }
    const southWall = !land[r + span]?.[col], eastWall = !land[r]?.[col + span];
    const level = curHeights?.[r]?.[col] ?? 2;
    if (subs.length) {
      const n = gridToIso(col, r), e = gridToIso(col + span, r), so = gridToIso(col + span, r + span), w = gridToIso(col, r + span);
      if (level > 2) {
        g.fillStyle = `rgba(255,238,200,${Math.min(0.36, (level - 2) * 0.08)})`;
        g.beginPath(); g.moveTo(n.x, n.y); g.lineTo(e.x, e.y); g.lineTo(so.x, so.y); g.lineTo(w.x, w.y); g.closePath(); g.fill();
      }
      const lower = (x, y) => !land[y]?.[x] || (curHeights?.[y - y % 2]?.[x - x % 2] ?? 2) < level;
      const line = (ax, ay, bx, by) => { const p = gridToIso(ax, ay), q = gridToIso(bx, by); g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.stroke(); };
      g.strokeStyle = 'rgba(232,250,236,0.7)'; g.lineWidth = 0.75;
      for (let k = 0; k < span; k++) {
        const x = col + k, y = r + k;
        if (land[r]?.[x] && lower(x, r - 1) && !(water[r][x] && water[r - 1]?.[x])) line(x, r, x + 1, r);
        if (land[y]?.[col] && lower(col - 1, y) && !(water[y][col] && water[y][col - 1])) line(col, y, col, y + 1);
      }
    }
    const heightAt = (x, y) => land[y]?.[x] ? (curHeights?.[y - y % 2]?.[x - x % 2] ?? 2) : null;
    for (const [x, y] of subs) {
      const edge = (ax, ay, bx, by, nx, ny) => { if (water[y][x] && water[ny]?.[nx]) return; const p = gridToIso(ax, ay), q = gridToIso(bx, by); wallLine(g, p.x, p.y, q.x, q.y); };
      const s = heightAt(x, y + 1), e = heightAt(x + 1, y), n = heightAt(x, y - 1), w = heightAt(x - 1, y);
      if (s !== null && s < level) edge(x, y + 1, x + 1, y + 1, x, y + 1);
      if (e !== null && e < level) edge(x + 1, y, x + 1, y + 1, x + 1, y);
      if (n !== null && n > level) edge(x, y, x + 1, y, x, y - 1);
      if (w !== null && w > level) edge(x, y, x, y + 1, x - 1, y);
    }
    for (const [x, y] of subs) {
      const edge = (ax, ay, bx, by) => { const p = gridToIso(ax, ay), q = gridToIso(bx, by); voidLine(g, p.x, p.y, q.x, q.y); };
      if (!land[y - 1]?.[x]) edge(x, y, x + 1, y);
      if (!land[y + 1]?.[x] && !(southWall && y === r + span - 1)) edge(x, y + 1, x + 1, y + 1);
      if (!land[y]?.[x - 1]) edge(x, y, x, y + 1);
      if (!land[y]?.[x + 1] && !(eastWall && x === col + span - 1)) edge(x + 1, y, x + 1, y + 1);
    }
    if (yOff) g.restore();
    return true;
  }

  function drawSideFacesForBlock(g, t, col, r, z, minWallPx = 0) {
    const { cols, rows, land, water } = t;
    const yOff = -z * ELEV_PX;
    const southVoid = r + 2 >= rows || !land[r + 2]?.[col];
    const eastVoid = col + 2 >= cols || !land[r]?.[col + 2];
    const southZ = southVoid ? -1 : (curHeights?.[r + 2]?.[col] ?? 0);
    const eastZ = eastVoid ? -1 : (curHeights?.[r]?.[col + 2] ?? 0);
    const hangD = 0;
    const sw = water[r + 1]?.[col] || water[r + 1]?.[col + 1] || water[r]?.[col];
    const ew = water[r]?.[col + 1] || water[r + 1]?.[col + 1] || water[r]?.[col];

    if (southVoid || z > southZ) {
      const hPx = southVoid ? Math.max(minWallPx, hangD + z * ELEV_PX) : (z - southZ) * ELEV_PX;
      const w = drawCubeWalls(g, col, r, 2, yOff, hPx, sw && (southVoid || z - southZ >= 1));
      if (w) {
        if (sw && (southVoid || z - southZ >= 1)) w.drawLeft('#7FE3E5', '#143c4a', null);
        else w.drawLeft('#b18783', '#221712', '#467a57');
        const westZ = land[r]?.[col - 2] ? (curHeights?.[r]?.[col - 2] ?? 0) : null;
        if (westZ !== null && westZ < z && !(sw && water[r][col - 2])) { const a = gridToIso(col, r + 2); wallLine(g, a.x, a.y + yOff, a.x, a.y + yOff + hPx); }
        for (let k = 0; k < 2; k++) {
          const a = gridToIso(col + k, r + 2), b = gridToIso(col + k + 1, r + 2);
          if (land[r + 2]?.[col + k] && !(water[r + 1]?.[col + k] && water[r + 2][col + k])) wallLine(g, a.x, a.y + yOff + hPx, b.x, b.y + yOff + hPx);
          if (!land[r + 2]?.[col + k]) voidLine(g, a.x, a.y + yOff + hPx, b.x, b.y + yOff + hPx);
          if (!land[r + 1]?.[col + k]) voidLine(g, a.x, a.y + yOff, b.x, b.y + yOff);
        }
        if (!land[r + 1]?.[col - 1]) { const a = gridToIso(col, r + 2); voidLine(g, a.x, a.y + yOff, a.x, a.y + yOff + hPx); }
      }
    }
    if (eastVoid || z > eastZ) {
      const hPx = eastVoid ? Math.max(minWallPx, hangD + z * ELEV_PX) : (z - eastZ) * ELEV_PX;
      const w = drawCubeWalls(g, col, r, 2, yOff, hPx, ew && (eastVoid || z - eastZ >= 1));
      if (w) {
        if (ew && (eastVoid || z - eastZ >= 1)) w.drawRight('#7FE3E5', '#194959', null);
        else w.drawRight('#634736', '#2b1d16', '#569168');
        const northZ = land[r - 2]?.[col] ? (curHeights?.[r - 2]?.[col] ?? 0) : null;
        if (northZ !== null && northZ < z && !(ew && water[r - 2][col])) { const a = gridToIso(col + 2, r); wallLine(g, a.x, a.y + yOff, a.x, a.y + yOff + hPx); }
        for (let k = 0; k < 2; k++) {
          const a = gridToIso(col + 2, r + k), b = gridToIso(col + 2, r + k + 1);
          if (land[r + k]?.[col + 2] && !(water[r + k]?.[col + 1] && water[r + k][col + 2])) wallLine(g, a.x, a.y + yOff + hPx, b.x, b.y + yOff + hPx);
          if (!land[r + k]?.[col + 2]) voidLine(g, a.x, a.y + yOff + hPx, b.x, b.y + yOff + hPx);
          if (!land[r + k]?.[col + 1]) voidLine(g, a.x, a.y + yOff, b.x, b.y + yOff);
        }
        if (!land[r - 1]?.[col + 1]) { const a = gridToIso(col + 2, r); voidLine(g, a.x, a.y + yOff, a.x, a.y + yOff + hPx); }
      }
    }
  }

  function drawElevBlock(g, col, r, zoom = 1.85) {
    if (!lastTerrain || !curHeights) return;
    const z = curHeights[r]?.[col] ?? 0;
    if (z >= 3) drawSideFacesForBlock(g, lastTerrain, col, r, z, 14);
    paintBlockSurface(g, lastTerrain, col, r, 2, zoom, -z * ELEV_PX);
  }

  function drawElevSlot(g, ch, b) {
    if (!ch.elevCvs) return;
    g.drawImage(ch.elevCvs, b.sx, b.sy, b.sw, b.sh, b.wx, b.wy, b.ww, b.wh);
  }

  function getChunk(cx, cy) {
    const key = `${cx}_${cy}`;
    if (chunkCache.has(key)) {
      const hit = chunkCache.get(key);
      chunkCache.delete(key);
      chunkCache.set(key, hit);
      return hit;
    }
    if (!lastTerrain) return null;
    if (staleChunks.has(key)) {
      dropChunkTextures(staleChunks.get(key));
      staleChunks.delete(key);
    }

    const { cols, rows, land, water, veins } = lastTerrain;
    const cStart = cx * CHUNK_TILES, cEnd = Math.min(cols, cStart + CHUNK_TILES);
    const rStart = cy * CHUNK_TILES, rEnd = Math.min(rows, rStart + CHUNK_TILES);

    let hasAny = false;
    for (let y = rStart; y < rEnd && !hasAny; y++)
      for (let x = cStart; x < cEnd; x++) if (land[y][x] || (y >= 4 && land[y - 4]?.[x]) || (x >= 4 && land[y]?.[x - 4])) { hasAny = true; break; }
    if (!hasAny) {
      const empty = { empty: true, dynBlocks: [], twinkles: [], voidEdges: [] };
      chunkCache.set(key, empty);
      return empty;
    }

    setGrid(cols, rows);
    const nIso = gridToIso(cStart, rStart), eIso = gridToIso(cStart + CHUNK_TILES, rStart);
    const sIso = gridToIso(cStart + CHUNK_TILES, rStart + CHUNK_TILES), wIso = gridToIso(cStart, rStart + CHUNK_TILES);
    const wx0 = wIso.x - CHUNK_PAD, wy0 = nIso.y - CHUNK_PAD;
    const ww = (eIso.x - wIso.x) + CHUNK_PAD * 2, wh = (sIso.y - nIso.y) + CHUNK_PAD * 2;

    const c = document.createElement('canvas');
    c.width = Math.ceil(ww * CHUNK_SCALE);
    c.height = Math.ceil(wh * CHUNK_SCALE);
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.save();
    g.scale(CHUNK_SCALE, CHUNK_SCALE);
    g.translate(-wx0, -wy0);

    const dynBlocks = [], twinkles = [], voidEdges = [];

    for (let y = rStart; y < rEnd; y++) {
      const lRow = land[y], wRow = water[y];
      for (let x = cStart; x < cEnd; x++) {
        if (!lRow[x]) continue;
        if (hash(x, y) <= (wRow[x] ? 0.16 : 0.02)) twinkles.push(x, y);
        let mask = 0;
        for (let ei = 0; ei < 4; ei++) {
          const [nx, ny] = EDGE_DIRS[ei];
          if (!land[y + ny]?.[x + nx]) mask |= (1 << ei);
        }
        if (mask) voidEdges.push(x, y, mask);
      }
    }

    for (let r = rStart; r < rEnd; r += 2) {
      for (let col = cStart; col < cEnd; col += 2) {
        if (!land[r]?.[col] && !land[r + 1]?.[col + 1] && !land[r]?.[col + 1] && !land[r + 1]?.[col]) {
          const nearLand = (land[r]?.[col - 4] || land[r]?.[col + 4] || land[r - 4]?.[col] || land[r + 4]?.[col]);
          if (nearLand && hash(col * 17.3, r * 11.9) > 0.945) {
            const dz = 10 + Math.floor(hash(col, r) * 14);
            drawIsoBox(g, col + 0.35, r + 0.35, 1.3, 1.3, dz, '#55938f', '#b08983', '#634736', null, false);
            const [n, e, so, w] = [[0.35, 0.35], [1.65, 0.35], [1.65, 1.65], [0.35, 1.65]].map(([x, y]) => gridToIso(col + x, r + y));
            const path = [[n.x, n.y - dz], [e.x, e.y - dz], [e.x, e.y], [so.x, so.y], [w.x, w.y], [w.x, w.y - dz], [n.x, n.y - dz]];
            for (let i = 1; i < path.length; i++) voidLine(g, ...path[i - 1], ...path[i]);
          }
          continue;
        }
        const z = curHeights?.[r]?.[col] ?? 0;
        let needDyn = false;
        if (z >= 3) {
          if (r + 2 >= rows || !land[r + 2]?.[col] || col + 2 >= cols || !land[r]?.[col + 2]) {
            needDyn = true;
          } else {
            for (let dy = 0; dy <= 6 && !needDyn; dy += 2) {
              for (let dx = 0; dx <= 6; dx += 2) {
                if (dx === 0 && dy === 0) continue;
                const rx = col - dx, ry = r - dy;
                if (rx < 0 || ry < 0 || !land[ry]?.[rx] || (curHeights?.[ry]?.[rx] ?? 0) < z) {
                  needDyn = true; break;
                }
              }
            }
          }
        } else if (land[r]?.[col]) {
          for (let dy = 0; dy <= 4 && !needDyn; dy += 2) {
            for (let dx = 0; dx <= 4; dx += 2) {
              if ((dx === 0 && dy === 0) || dx + dy > 6) continue;
              const rx = col - dx, ry = r - dy;
              if (rx >= 0 && ry >= 0 && land[ry]?.[rx] && (curHeights?.[ry]?.[rx] ?? 0) >= 3) {
                if (!land[ry + 2]?.[rx] || !land[ry]?.[rx + 2]) { needDyn = true; break; }
              }
            }
          }
        }
        if (needDyn && land[r]?.[col]) {
          const midX = gridToIso(col + 1, r + 1).x;
          const nIsoY = gridToIso(col, r).y, sIsoY = gridToIso(col + 2, r + 2).y, yOff = -z * ELEV_PX;
          const southVoid = r + 2 >= rows || !land[r + 2]?.[col];
          const eastVoid = col + 2 >= cols || !land[r]?.[col + 2];
          const southZ = southVoid ? -1 : (curHeights?.[r + 2]?.[col] ?? 0);
          const eastZ = eastVoid ? -1 : (curHeights?.[r]?.[col + 2] ?? 0);
          const hS = (southVoid || z > southZ) ? (southVoid ? Math.max(14, z * ELEV_PX) : (z - southZ) * ELEV_PX) : 0;
          const hE = (eastVoid || z > eastZ) ? (eastVoid ? Math.max(14, z * ELEV_PX) : (z - eastZ) * ELEV_PX) : 0;
          const wallMax = z >= 3 ? Math.max(hS, hE) : 0;
          const wx = Math.floor(midX - 31), wy = Math.floor(nIsoY + yOff - 3);
          const bww = 62, bwh = Math.ceil(sIsoY + yOff + Math.max(wallMax + 6, 28) - wy);
          dynBlocks.push({ col, r, z, wx, wy, ww: bww, wh: bwh, sx: 0, sy: 0, sw: bww * CHUNK_SCALE, sh: bwh * CHUNK_SCALE });
        }
        if (z >= 3 && needDyn) continue;
        drawSideFacesForBlock(g, lastTerrain, col, r, z, 20);
        paintBlockSurface(g, lastTerrain, col, r, 2, CHUNK_SCALE, -z * ELEV_PX);
      }
    }

    for (const v of veins) {
      if (v.gx + v.w >= cStart && v.gx < cEnd && v.gy + v.h >= rStart && v.gy < rEnd) {
        const vz = curHeights?.[v.gy]?.[v.gx] ?? 0;
        g.save(); if (vz) g.translate(0, -vz * ELEV_PX);
        drawIsoPoly(g, v.gx, v.gy, v.w, v.h, v.covered ? null : 'rgba(245,196,81,0.69)', '#f5c451', 1.2);
        if (!v.covered && hasImg('goldvein')) {
          const im = IMG.goldvein, p = gridToIso(v.gx + v.w / 2, v.gy + v.h / 2), front = gridToIso(v.gx + 2.4, v.gy + 2.2);
          const w = (v.w + v.h) * (ISO_W / 4), h = w * (im.naturalHeight / im.naturalWidth);
          drawImgResampled(g, im, p.x - w / 2, front.y - h, w, h, 'goldvein', CHUNK_SCALE, false);
        } else if (!v.covered) {
          drawIsoBox(g, v.gx + 0.6, v.gy + 0.6, 1.1, 1.1, 8, '#fde047', '#b45309', '#f5c451', '#451a03');
          drawIsoBox(g, v.gx + 1.5, v.gy + 1.3, 0.9, 0.9, 6, '#f5c451', '#92400e', '#d97706', '#451a03');
        }
        g.restore();
      }
    }
    g.restore();

    let elevCvs = null;
    if (dynBlocks.length > 0) {
      const PAD = 2, MAX_W = 1280;
      let curX = PAD, curY = PAD, rowH = 0, atlasW = 0;
      for (let i = 0; i < dynBlocks.length; i++) {
        const b = dynBlocks[i];
        if (curX > PAD && curX + b.sw + PAD > MAX_W) { curX = PAD; curY += rowH + PAD; rowH = 0; }
        b.sx = curX; b.sy = curY;
        curX += b.sw + PAD;
        if (curX > atlasW) atlasW = curX;
        if (b.sh > rowH) rowH = b.sh;
      }
      elevCvs = document.createElement('canvas');
      elevCvs.width = Math.max(2, atlasW);
      elevCvs.height = Math.max(2, curY + rowH + PAD);
      const eg = elevCvs.getContext('2d');
      eg.imageSmoothingEnabled = true;
      eg.imageSmoothingQuality = 'high';
      for (let i = 0; i < dynBlocks.length; i++) {
        const b = dynBlocks[i];
        eg.save();
        eg.beginPath(); eg.rect(b.sx, b.sy, b.sw, b.sh); eg.clip();
        eg.scale(CHUNK_SCALE, CHUNK_SCALE);
        eg.translate(b.sx / CHUNK_SCALE - b.wx, b.sy / CHUNK_SCALE - b.wy);
        if (b.z >= 3) drawSideFacesForBlock(eg, lastTerrain, b.col, b.r, b.z, 14);
        paintBlockSurface(eg, lastTerrain, b.col, b.r, 2, CHUNK_SCALE, -b.z * ELEV_PX);
        eg.restore();
      }
    }

    const entry = { cvs: c, elevCvs, wx0, wy0, ww, wh, dynBlocks, twinkles, voidEdges };
    chunkCache.set(key, entry);
    if (chunkCache.size > maxChunks) {
      const oldestKey = chunkCache.keys().next().value;
      const oldest = chunkCache.get(oldestKey);
      dropChunkTextures(oldest);
      chunkCache.delete(oldestKey);
    }
    return entry;
  }

  function getVisibleChunks(x0, y0, vw, vh) {
    if (!lastTerrain) return [];
    const { cols, rows } = lastTerrain;
    const cxMax = Math.ceil(cols / CHUNK_TILES), cyMax = Math.ceil(rows / CHUNK_TILES);
    const coords = [];
    for (let cy = 0; cy < cyMax; cy++) {
      for (let cx = 0; cx < cxMax; cx++) {
        const cStart = cx * CHUNK_TILES, rStart = cy * CHUNK_TILES;
        const nIso = gridToIso(cStart, rStart), eIso = gridToIso(cStart + CHUNK_TILES, rStart);
        const sIso = gridToIso(cStart + CHUNK_TILES, rStart + CHUNK_TILES), wIso = gridToIso(cStart, rStart + CHUNK_TILES);
        const wx0 = wIso.x - CHUNK_PAD, wy0 = nIso.y - CHUNK_PAD;
        const ww = (eIso.x - wIso.x) + CHUNK_PAD * 2, wh = (sIso.y - nIso.y) + CHUNK_PAD * 2;
        if (wx0 + ww < x0 || wx0 > x0 + vw || wy0 + wh < y0 || wy0 > y0 + vh) continue;
        coords.push([cx, cy]);
      }
    }
    maxChunks = Math.max(MIN_CHUNKS, coords.length + 16);
    const out = [];
    let rebuilt = 0;
    for (let i = 0; i < coords.length; i++) {
      const cx = coords[i][0], cy = coords[i][1], key = `${cx}_${cy}`;
      let ch = chunkCache.get(key);
      if (!ch) {
        if (staleChunks.has(key) && rebuilt >= 2) {
          ch = staleChunks.get(key);
        } else {
          ch = getChunk(cx, cy);
          rebuilt++;
        }
      } else {
        chunkCache.delete(key);
        chunkCache.set(key, ch);
      }
      if (ch && !ch.empty) out.push(ch);
    }
    return out;
  }

  function drawTerrain(g, camX, camY, vw, vh) {
    if (!lastTerrain) return;
    const prevS = g.imageSmoothingEnabled;
    g.imageSmoothingEnabled = true;
    const visible = getVisibleChunks(camX, camY, vw, vh);
    for (let i = 0; i < visible.length; i++) {
      const ch = visible[i];
      g.drawImage(ch.cvs, ch.wx0, ch.wy0, ch.ww, ch.wh);
    }
    g.imageSmoothingEnabled = prevS;
  }

  function buildTerrain(cols, rows, land, rocks, water, veins, roads = null, heights = null, depths = null) {
    setGrid(cols, rows);
    if (heights) curHeights = heights;
    if (depths) curDepths = depths;
    clearTimeout(rebuildTimer);
    rebuildTimer = null;
    clearChunks();
    lastTerrain = { cols, rows, land, rocks, water, veins, roads, heights: curHeights, depths: curDepths };
    return null;
  }

  function invalidateArea(gx0, gy0, gx1, gy1) {
    const cx0 = Math.max(0, Math.floor((gx0 - 4) / CHUNK_TILES));
    const cy0 = Math.max(0, Math.floor((gy0 - 4) / CHUNK_TILES));
    const cx1 = Math.floor((gx1 + 8) / CHUNK_TILES);
    const cy1 = Math.floor((gy1 + 8) / CHUNK_TILES);
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      const key = `${cx}_${cy}`, hit = chunkCache.get(key);
      if (hit) {
        chunkCache.delete(key);
        if (!hit.empty && !staleChunks.has(key)) staleChunks.set(key, hit);
        else dropChunkTextures(hit);
      }
    }
  }

  function drawMapTower(g, mt, zoom = 1.85) {
    const me = LOCAL_OWNER === 1 ? mt.p1 : mt.p2;
    const op = LOCAL_OWNER === 1 ? mt.p2 : mt.p1;
    const rad = mt.rad || 4, both = me && op;
    const fill = both ? 'rgba(196,181,253,0.14)' : (me ? 'rgba(56,189,248,0.14)' : (op ? 'rgba(251,113,133,0.14)' : 'rgba(255,255,255,0.08)'));
    const stroke = both ? '#c4b5fd' : (me ? '#38bdf8' : (op ? '#fb7185' : 'rgba(255,255,255,0.45)'));
    drawIsoPoly(g, mt.gx - rad, mt.gy - rad, mt.w + rad * 2, mt.h + rad * 2, fill, stroke, 1.5);

    const p = gridToIso(mt.gx + mt.w / 2, mt.gy + mt.h / 2);
    const customKey = mt.sprite || (mt.bonus ? `maptower_${mt.bonus}` : null);
    const spriteKey = (customKey && hasImg(customKey)) ? customKey : 'maptower';
    if (hasImg(spriteKey)) {
      const im = IMG[spriteKey], sPt = gridToIso(mt.gx + mt.w, mt.gy + mt.h);
      const w = (mt.w + mt.h) * (ISO_W / 2) * 1.04, h = w * (im.naturalHeight / im.naturalWidth);
      drawImgResampled(g, im, p.x - w / 2, sPt.y - h + 2, w, h, spriteKey, zoom, true);
      return;
    }
    drawIsoBox(g, mt.gx + 0.7, mt.gy + 0.7, mt.w - 1.4, mt.h - 1.4, 48, '#647d99', '#314257', '#445973', '#1d2836');
    g.strokeStyle = stroke; g.lineWidth = 2; g.beginPath(); g.arc(p.x, p.y - 46, 18, 0, Math.PI * 2); g.stroke();
    g.fillStyle = me ? '#38bdf8' : '#334155'; g.fillRect(Math.round(p.x - 8), Math.round(p.y - 50), 6, 6);
    g.fillStyle = op ? '#fb7185' : '#334155'; g.fillRect(Math.round(p.x + 2), Math.round(p.y - 50), 6, 6);
    g.fillStyle = '#497d60'; g.fillRect(Math.round(p.x - 12), Math.round(p.y - 10), 9, 6);
  }

  function drawPortal(g, pt, t, zoom = 1.85) {
    const pulse = 0.85 + Math.sin(t * 4 + pt.id) * 0.15;
    const cx = pt.gx + 2, cy = pt.gy + 2;
    drawIsoPoly(g, pt.gx, pt.gy, 4, 4, pt.warn > 0 ? 'rgba(251,113,133,0.16)' : 'rgba(192,132,252,0.18)', pt.warn > 0 ? '#fb7185' : '#c084fc', 1.6);
    const p = gridToIso(cx, cy);
    if (hasImg('portal')) {
      const im = IMG.portal, sPt = gridToIso(pt.gx + 4, pt.gy + 4);
      const w = 4 * ISO_W * 1.12, h = w * (im.naturalHeight / im.naturalWidth);
      drawImgResampled(g, im, p.x - w / 2, sPt.y - h + 2 + Math.sin(t * 3 + pt.id) * 1.5, w, h, 'portal', zoom, true);
      return;
    }
    drawIsoEllipse(g, cx, cy, 1.8 * pulse, pt.warn > 0 ? 'rgba(251,113,133,0.30)' : 'rgba(168,85,247,0.35)', '#f43f5e');
    drawIsoEllipse(g, cx, cy, 0.95 * pulse, 'rgba(15,23,42,0.85)', '#e879f9');
    g.fillStyle = pt.warn > 0 ? '#fda4af' : '#f0abfc';
    g.fillRect(Math.round(p.x - 3), Math.round(p.y - 8 - Math.sin(t * 5 + pt.id) * 3), 6, 6);
  }

  function drawChest(g, ch, t, tile = 20, zoom = 1.85) {
    const p = gridToIso(ch.x / tile, ch.y / tile), bob = Math.sin(t * 4 + ch.id) * 2;
    drawIsoEllipse(g, ch.x / tile, ch.y / tile, 1.1, 'rgba(245,196,81,0.18)', 'rgba(245,196,81,0.65)');
    if (hasImg('chest')) {
      const im = IMG.chest, scale = 28 / im.naturalHeight;
      const w = im.naturalWidth * scale, h = im.naturalHeight * scale;
      drawImgResampled(g, im, p.x - w / 2, p.y - h + 4 + bob, w, h, 'chest', zoom, true);
      return;
    }
    g.fillStyle = '#78350f'; g.fillRect(Math.round(p.x - 9), Math.round(p.y - 12 + bob), 18, 12);
    g.fillStyle = '#f5c451'; g.fillRect(Math.round(p.x - 10), Math.round(p.y - 13 + bob), 20, 4);
    g.fillStyle = '#fef08a'; g.fillRect(Math.round(p.x - 2), Math.round(p.y - 9 + bob), 4, 5);
  }

  function drawBuilding(g, b, cardDef = null, zoom = 1.85) {
    const tc = teamCols(b.owner);
    drawIsoPoly(g, b.gx, b.gy, b.w, b.h, b.owner === LOCAL_OWNER ? 'rgba(56,189,248,0.14)' : 'rgba(251,113,133,0.14)', tc.main, 1.4);
    const p = gridToIso(b.gx + b.w / 2, b.gy + b.h / 2);
    const spriteKey = resolveSpriteKey((cardDef && cardDef.sprite) ? cardDef.sprite : b.cardId, b.owner);

    if (hasImg(spriteKey)) {
      const im = IMG[spriteKey], sPt = gridToIso(b.gx + b.w, b.gy + b.h);
      const imgW = (b.w + b.h) * (ISO_W / 2) * 1.04, imgH = imgW * (im.naturalHeight / im.naturalWidth);
      if (b.rot) {
        g.save();
        g.translate(p.x, 0);
        g.scale(-1, 1);
        drawImgResampled(g, im, -imgW / 2, sPt.y - imgH + 2, imgW, imgH, spriteKey, zoom, true);
        g.restore();
      } else {
        drawImgResampled(g, im, p.x - imgW / 2, sPt.y - imgH + 2, imgW, imgH, spriteKey, zoom, true);
      }
      return;
    }

    if (b.cardId === 'crystal') {
      drawIsoBox(g, b.gx + 0.4, b.gy + 0.4, b.w - 0.8, b.h - 0.8, 12, '#475569', '#1e293b', '#334155', '#0f172a');
      drawIsoBox(g, b.gx + 1.4, b.gy + 1.4, b.w - 2.8, b.h - 2.8, 42, '#67e8f9', '#0284c7', '#38bdf8', '#082f49');
      g.fillStyle = '#e0f2fe'; g.fillRect(Math.round(p.x - 6), Math.round(p.y - 58), 12, 14);
    } else if (b.cardId === 'farm' || b.cardId === 'estate') {
      drawIsoPoly(g, b.gx + 0.15, b.gy + 0.15, b.w - 0.3, b.h - 0.3, '#3d7055', null);
      drawIsoPoly(g, b.gx + 0.35, b.gy + 0.35, b.w - 0.7, b.h - 0.7, b.cardId === 'estate' ? '#f472b6' : '#eab308', '#254735', 1);
      drawIsoBox(g, b.gx + 0.4, b.gy + 0.4, 1.4, 1.4, 16, tc.main, '#36485e', '#4b627d', '#1c2633');
    } else if (b.cardId === 'mine' || b.cardId === 'midas') {
      drawIsoBox(g, b.gx + 0.3, b.gy + 0.3, b.w - 0.6, b.h - 0.6, 15, b.cardId === 'midas' ? '#fde047' : '#785038', '#473022', '#5c3d2c', '#261810');
      g.fillStyle = '#f5c451'; g.fillRect(Math.round(p.x - 5), Math.round(p.y - 9), 10, 6);
    } else if (b.cardId === 'quarry') {
      drawIsoPoly(g, b.gx + 0.15, b.gy + 0.15, b.w - 0.3, b.h - 0.3, '#334155', '#1e293b', 1);
      drawIsoBox(g, b.gx + 0.35, b.gy + 0.35, 1.2, 1.2, 16, '#94a3b8', '#475569', '#64748b', '#1e293b');
      drawIsoBox(g, b.gx + 1.5, b.gy + 1.2, 1.1, 1.1, 10, '#cbd5e1', '#64748b', '#94a3b8', '#1e293b');
      g.fillStyle = '#78350f'; g.fillRect(Math.round(p.x - 2), Math.round(p.y - 26), 4, 16);
      g.fillStyle = tc.main; g.fillRect(Math.round(p.x - 4), Math.round(p.y - 27), 10, 3);
    } else if (b.cardId === 'airship_yard') {
      drawIsoBox(g, b.gx + 0.3, b.gy + 0.3, b.w - 0.6, b.h - 0.6, 16, '#7c5836', '#473022', '#5e4028', '#261810');
      drawIsoBox(g, b.gx + 0.5, b.gy + 0.5, 1.2, 1.2, 34, tc.main, '#334155', '#475569', '#1e293b');
      g.fillStyle = '#e2e8f0'; g.beginPath(); g.ellipse(p.x + 6, p.y - 34, 16, 8, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = tc.main; g.fillRect(Math.round(p.x - 6), Math.round(p.y - 36), 24, 4);
      g.fillStyle = '#78350f'; g.fillRect(Math.round(p.x - 1), Math.round(p.y - 26), 14, 5);
    } else if (b.cardId === 'wall') {
      drawIsoBox(g, b.gx + 0.1, b.gy + 0.1, b.w - 0.2, b.h - 0.2, 20, '#738ca6', '#3a4b5e', '#526880', '#1e2833');
      g.fillStyle = tc.main; g.fillRect(Math.round(p.x - 3), Math.round(p.y - 12), 6, 6);
    } else if (b.cardId === 'shrine' || b.cardId === 'sanctum') {
      drawIsoBox(g, b.gx + 0.3, b.gy + 0.3, b.w - 0.6, b.h - 0.6, b.w > 3 ? 22 : 14, '#647d99', '#3b4e66', '#4f6885', '#1d2836');
      g.fillStyle = b.cardId === 'sanctum' ? '#f472b6' : '#4ade80';
      g.fillRect(Math.round(p.x - 6), Math.round(p.y - (b.w > 3 ? 30 : 22)), 12, 10);
    } else if (b.cardId === 'wizardhome') {
      drawIsoBox(g, b.gx + 0.35, b.gy + 0.35, b.w - 0.7, b.h - 0.7, 34, '#6d28d9', '#3b0764', '#4c1d95', '#1e1b4b');
      g.fillStyle = '#67e8f9'; g.fillRect(Math.round(p.x - 4), Math.round(p.y - 40), 8, 8);
    } else if (b.cardId === 'hauntedtree') {
      drawIsoBox(g, b.gx + 0.5, b.gy + 0.5, b.w - 1, b.h - 1, 22, '#3b2f4a', '#241b2f', '#2e233b', '#140f1a');
      g.fillStyle = '#a7f3d0'; g.fillRect(Math.round(p.x - 5), Math.round(p.y - 24), 4, 4); g.fillRect(Math.round(p.x + 2), Math.round(p.y - 24), 4, 4);
    } else {
      const tall = ['watchtower','spire','monolith','clockwork','goblin_totem','goblintotem'].includes(b.cardId) || (cardDef && cardDef.range) ? 38 : (b.w >= 4 ? 26 : 20);
      drawIsoBox(g, b.gx + 0.25, b.gy + 0.25, b.w - 0.5, b.h - 0.5, tall, b.cardId === 'monolith' ? '#7c3aed' : '#5b7594', '#2d3e52', '#435a75', '#1a2430');
      drawIsoPoly(g, b.gx + b.w * 0.35, b.gy + b.h * 0.35, b.w * 0.3, b.h * 0.3, tc.main, tc.glow, 1);
      g.fillStyle = tc.glow; g.fillRect(Math.round(p.x - 4), Math.round(p.y - tall - 4), 8, 8);
    }
  }

  function drawUnitOverlays(g, u, def, ix, iy, bob) {
    const t = performance.now() * 0.012 + (u.id || 0);
    if (u.slowTimer > 0) {
      const isAir = u.unitId === 'airship';
      const w = Math.max(12, def.r * 1.45), z = Math.max(18, (def.sz || 22) * (isAir ? 0.92 : 0.76));
      const lift = isAir ? 7 : 0, by = iy + 3 - lift;
      const sx = w / 28, sy = (w + z) / 72;
      const dx = Math.round(ix - 64 * sx), dy = Math.round(by - 110 * sy);
      const dw = Math.round(128 * sx), dh = Math.round(128 * sy);
      const fzSlot = getFreezeSlot();
      g.imageSmoothingEnabled = true;
      if (fzSlot) g.drawImage(fzSlot.cvs, fzSlot.sx, fzSlot.sy, fzSlot.sw, fzSlot.sh, dx, dy, dw, dh);
      else g.drawImage(getFreezeSprite(), dx, dy, dw, dh);
    }
    if (u.burnTimer > 0) {
      const h = Math.max(12, (def.sz || 22) * 0.65);
      for (let i = 0; i < 4; i++) {
        const ox = Math.sin(t * 1.3 + i * 1.9) * (def.r * 0.55);
        const oy = -((t * 1.8 + i * 5) % h);
        g.fillStyle = i % 2 === 0 ? '#fb923c' : '#fde047';
        g.fillRect(Math.round(ix + ox - 1), Math.round(iy + bob + oy - 2), 2.5, 3);
      }
    }
    if (u.charmTimer > 0) {
      const topY = iy + bob - Math.max(18, (def.sz || 22) * 0.85);
      const ox = Math.cos(t * 0.9) * 5;
      g.fillStyle = '#c084fc'; g.fillRect(Math.round(ix + ox - 1.5), Math.round(topY), 3, 3);
      g.fillStyle = '#f5d0fe'; g.fillRect(Math.round(ix - ox - 1), Math.round(topY - 3), 2, 2);
    }
  }

  function drawUnit(g, u, def, ix, iy, shadowY = iy) {
    const isWave = !!u.isWave;
    const tc = teamCols(u.owner, isWave), bob = u.slowTimer > 0 ? 0 : Math.sin(u.walkPhase) * 1.1;
    const isAir = u.unitId === 'airship';
    const spriteKey = def.sprite || u.unitId;
    const prevS = g.imageSmoothingEnabled;

    if (u.inWater && shadowY === iy) {
      g.strokeStyle = 'rgba(165,243,252,0.75)'; g.lineWidth = 1.4;
      g.beginPath(); g.ellipse(ix, shadowY + 2, def.r * 0.75, def.r * 0.38, 0, 0, Math.PI * 2); g.stroke();
    } else {
      const rx = def.r * (isAir ? 0.85 : 0.65), ry = def.r * (isAir ? 0.42 : 0.32);
      const shSlot = getShadowSlot();
      g.imageSmoothingEnabled = true;
      g.save();
      g.globalAlpha = isAir ? 0.32 : 0.45;
      if (shSlot) g.drawImage(shSlot.cvs, shSlot.sx, shSlot.sy, shSlot.sw, shSlot.sh, Math.round(ix - rx), Math.round(shadowY + 2 - ry), Math.round(rx * 2), Math.round(ry * 2));
      else g.drawImage(getShadowSprite(), Math.round(ix - rx), Math.round(shadowY + 2 - ry), Math.round(rx * 2), Math.round(ry * 2));
      g.restore();
    }

    g.imageSmoothingEnabled = false;

    if (hasImg(spriteKey)) {
      const im = IMG[spriteKey];
      const mult = isAir ? 0.90 : ((def.sz >= 35) ? 0.68 : 0.58);
      const scale = (def.sz * mult) / im.naturalHeight;
      const w = im.naturalWidth * scale, h = im.naturalHeight * scale;
      const lift = isAir ? 7 : 0;
      const dx = Math.round(-w / 2), dy = Math.round(-h + 3 - lift), dw = Math.round(w), dh = Math.round(h);
      const baked = getBakedUnitSlot(spriteKey, im, u.owner, isWave, dw, dh, def.sz >= 27);

      g.save();
      g.translate(Math.round(ix), Math.round(iy + bob));
      g.scale(u.facing, 1);
      if (baked) {
        const s = baked.slot;
        if (baked.padded) g.drawImage(s.cvs, s.sx, s.sy, s.sw, s.sh, dx - 2, dy - 2, dw + 4, dh + 4);
        else g.drawImage(s.cvs, s.sx, s.sy, s.sw, s.sh, dx, dy, dw, dh);
      } else {
        g.drawImage(im, dx, dy, dw, dh);
      }
      g.restore();
      drawUnitOverlays(g, u, def, ix, iy, bob);
      g.imageSmoothingEnabled = prevS;
      return;
    }

    g.save();
    g.translate(Math.round(ix), Math.round(iy - def.sz * 0.22 + bob));
    g.scale(u.facing * 0.62, 0.62);
    if (u.owner === 1 || u.owner === 2 || (u.owner === 3 && isWave)) { g.shadowColor = u.owner === LOCAL_OWNER ? '#38bdf8' : (window.CO_OP && u.owner < 3 ? '#a78bfa' : '#ff4d6d'); g.shadowBlur = 4; }

    if (u.unitId === 'militia') {
      g.fillStyle = '#1e293b'; g.fillRect(-4, -3, 8, 10); g.fillStyle = tc.main; g.fillRect(-5, -1, 4, 6);
      g.fillStyle = '#94a3b8'; g.fillRect(-4, -9, 8, 5); g.fillStyle = tc.glow; g.fillRect(1, -6, 3, 2);
      g.fillStyle = '#92400e'; g.beginPath(); g.arc(4, 1, 4, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#cbd5e1'; g.lineWidth = 2; g.beginPath(); g.moveTo(-2, 4); g.lineTo(10, -10); g.stroke();
    } else if (u.unitId === 'crossbow' || u.unitId === 'ranger') {
      g.fillStyle = u.unitId === 'ranger' ? '#0f172a' : '#141a24'; g.fillRect(-4, -3, 7, 10);
      g.fillStyle = u.unitId === 'ranger' ? '#67e8f9' : tc.dark; g.fillRect(-8, -2, 5, 7);
      g.fillStyle = tc.main; g.beginPath(); g.moveTo(-5, -4); g.lineTo(4, -4); g.lineTo(-2, -12); g.closePath(); g.fill();
      g.fillStyle = '#fde047'; g.fillRect(1, -6, 3, 2);
      g.strokeStyle = u.unitId === 'ranger' ? '#67e8f9' : '#b45309'; g.lineWidth = 2;
      g.beginPath(); g.arc(4, -1, 6, -Math.PI * 0.45, Math.PI * 0.45); g.stroke();
      g.fillStyle = '#67e8f9'; g.fillRect(2, -2, 9, 2);
    } else if (u.unitId === 'knight' || u.unitId === 'paladin') {
      g.fillStyle = u.unitId === 'paladin' ? '#f5c451' : '#475569'; g.fillRect(-7, -5, 14, 13);
      g.fillStyle = u.unitId === 'paladin' ? '#fef08a' : '#94a3b8'; g.fillRect(-6, -12, 11, 7);
      g.fillStyle = tc.main; g.fillRect(-4, -16, 6, 4);
      g.fillStyle = '#e2e8f0'; g.fillRect(2, -3, 7, 9); g.fillStyle = tc.main; g.fillRect(4, -2, 3, 7);
      g.fillStyle = '#f8fafc'; g.fillRect(-8, -14, 3, 11);
    } else if (u.unitId === 'assassin') {
      g.fillStyle = '#0f172a'; g.fillRect(-6, -3, 12, 9); g.fillStyle = tc.main; g.fillRect(-9, -4, 5, 4);
      g.fillStyle = '#1e293b'; g.fillRect(-3, -9, 7, 6);
      g.fillStyle = '#67e8f9'; g.fillRect(1, -7, 2, 1); g.fillRect(3, -6, 2, 1); g.fillRect(1, -5, 2, 1);
      g.fillStyle = '#c084fc'; g.fillRect(5, -3, 7, 2); g.fillRect(-10, 1, 6, 2);
    } else if (u.unitId === 'catapult') {
      g.fillStyle = '#5c4033'; g.fillRect(-10, 0, 20, 7);
      g.fillStyle = '#334155'; g.fillRect(-8, 6, 5, 5); g.fillRect(3, 6, 5, 5);
      g.strokeStyle = '#92400e'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(-4, 2); g.lineTo(5, -9); g.stroke();
      g.fillStyle = tc.glow; g.fillRect(3, -12, 6, 6);
    } else if (u.unitId === 'colossus' || u.unitId === 'eclipse') {
      const dark = u.unitId === 'eclipse';
      g.fillStyle = dark ? '#1e1b2e' : '#334155'; g.fillRect(-12, -12, 24, 24);
      g.fillStyle = dark ? '#f5c451' : '#475569'; g.fillRect(-15, -10, 6, 9); g.fillRect(9, -10, 6, 9);
      g.fillStyle = dark ? '#312e81' : '#64748b'; g.fillRect(-6, -18, 12, 8);
      g.fillStyle = dark ? '#c084fc' : tc.glow; g.fillRect(-3, -4, 6, 6);
      g.fillStyle = '#94a3b8'; g.fillRect(12, -14, 4, 22); g.fillStyle = dark ? '#f5c451' : tc.main; g.fillRect(8, -18, 11, 7);
    } else if (u.unitId === 'wyvern' || u.unitId === 'shadowdragon') {
      const sd = u.unitId === 'shadowdragon', flap = Math.sin(u.walkPhase * 1.4) * 5;
      g.fillStyle = sd ? '#2e1065' : tc.dark;
      g.beginPath(); g.moveTo(-4,-2); g.lineTo(-16,-10+flap); g.lineTo(-10,4); g.closePath(); g.fill();
      g.beginPath(); g.moveTo(4,-2); g.lineTo(15,-10+flap); g.lineTo(10,4); g.closePath(); g.fill();
      g.fillStyle = sd ? '#581c87' : tc.main; g.fillRect(-5, -8, 10, 14);
      g.fillStyle = '#1e293b'; g.fillRect(-4, -14, 9, 7); g.fillStyle = sd ? '#c084fc' : '#fb923c'; g.fillRect(4, -11, 4, 3);
    } else if (u.unitId === 'wizard') {
      g.fillStyle = '#4c1d95'; g.fillRect(-5, -4, 10, 11);
      g.fillStyle = '#7c3aed'; g.beginPath(); g.moveTo(-7,-9); g.lineTo(7,-9); g.lineTo(0,-19); g.closePath(); g.fill();
      g.fillStyle = '#f0abfc'; g.fillRect(6, -12, 3, 14);
    } else if (u.unitId === 'ghost') {
      g.fillStyle = 'rgba(167,243,208,0.85)'; g.fillRect(-5, -10, 10, 13);
      g.fillStyle = '#064e3b'; g.fillRect(-2, -7, 2, 2); g.fillRect(2, -7, 2, 2);
    } else if (u.unitId === 'airship') {
      const hover = u.slowTimer > 0 ? 0 : Math.sin(u.walkPhase * 0.9) * 2.5;
      g.scale(1.85, 1.85); g.translate(0, -14 + hover);
      g.fillStyle = tc.dark; g.fillRect(-16, -10, 5, 8);
      g.fillStyle = '#cbd5e1'; g.beginPath(); g.ellipse(0, -7, 15, 9, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = tc.main; g.fillRect(-11, -9, 22, 4);
      g.fillStyle = '#78350f'; g.fillRect(-7, 2, 14, 6);
      g.fillStyle = '#f5c451'; g.fillRect(5, 3, 5, 3);
      g.fillStyle = '#94a3b8'; g.fillRect(-11, 2, 3, 6);
    } else if (u.unitId === 'blacksmith') {
      g.fillStyle = '#334155'; g.fillRect(-5, -3, 10, 10); g.fillStyle = '#92400e'; g.fillRect(-4, -1, 8, 8);
      g.fillStyle = '#f1c27d'; g.fillRect(-3, -9, 6, 6); g.fillStyle = tc.main; g.fillRect(-4, -10, 8, 3);
      g.fillStyle = '#cbd5e1'; g.fillRect(5, -10, 3, 10); g.fillStyle = '#fb923c'; g.fillRect(4, -13, 6, 4);
    } else if (u.unitId === 'farmer') {
      g.fillStyle = '#3f6212'; g.fillRect(-4, -2, 8, 9); g.fillStyle = '#f1c27d'; g.fillRect(-3, -7, 6, 5);
      g.fillStyle = '#eab308'; g.fillRect(-7, -9, 14, 3); g.fillRect(-4, -12, 8, 3);
      g.strokeStyle = '#92400e'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(4, 4); g.lineTo(8, -9); g.stroke();
      g.fillStyle = '#cbd5e1'; g.fillRect(7, -11, 3, 3);
    } else if (u.unitId === 'miner') {
      g.fillStyle = '#475569'; g.fillRect(-4, -2, 8, 9); g.fillStyle = '#f1c27d'; g.fillRect(-3, -7, 6, 5);
      g.fillStyle = '#94a3b8'; g.fillRect(-5, -10, 10, 4); g.fillStyle = '#fde047'; g.fillRect(2, -9, 3, 2);
      g.strokeStyle = '#92400e'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(4, 4); g.lineTo(8, -9); g.stroke();
      g.fillStyle = '#cbd5e1'; g.fillRect(5, -11, 6, 2);
    } else if (u.unitId === 'deer') {
      g.fillStyle = '#b45309'; g.fillRect(-7, -3, 13, 7); g.fillStyle = '#92400e'; g.fillRect(4, -9, 5, 7);
      g.fillStyle = '#78350f'; g.fillRect(-6, 4, 2, 5); g.fillRect(3, 4, 2, 5);
      g.fillStyle = '#fde68a'; g.fillRect(4, -13, 2, 4); g.fillRect(7, -12, 2, 3);
    } else if (u.unitId === 'bear') {
      g.fillStyle = '#451a03'; g.fillRect(-10, -7, 20, 14); g.fillStyle = '#78350f'; g.fillRect(6, -9, 8, 8);
      g.fillStyle = '#f8fafc'; g.fillRect(10, -6, 2, 2); g.fillStyle = '#290f02'; g.fillRect(-8, 6, 5, 4); g.fillRect(3, 6, 5, 4);
    } else if (u.unitId === 'dryad') {
      g.fillStyle = '#15803d'; g.fillRect(-4, -4, 8, 12); g.fillStyle = '#4ade80'; g.fillRect(-3, -10, 6, 6);
      g.fillStyle = '#f472b6'; g.fillRect(-5, -13, 10, 4); g.fillStyle = '#78350f'; g.fillRect(5, -12, 2, 16); g.fillStyle = '#67e8f9'; g.fillRect(4, -14, 4, 4);
    } else {
      const s = Math.max(1, (def.sz || 22) / 22); g.scale(s, s);
      g.fillStyle = '#1e293b'; g.fillRect(-5, -4, 10, 11); g.fillStyle = tc.main; g.fillRect(-4, -3, 8, 7);
      g.fillStyle = '#cbd5e1'; g.fillRect(-4, -10, 8, 6); g.fillStyle = tc.glow; g.fillRect(1, -8, 3, 2);
      if (def.flying) { g.fillStyle = tc.dark; g.fillRect(-10, -8, 6, 4); g.fillRect(4, -8, 6, 4); }
    }
    g.restore();
    drawUnitOverlays(g, u, def, ix, iy, bob);
    g.imageSmoothingEnabled = prevS;
  }

  const BLDG_CARD_SCALE = 0.88;
  function paintCardArt(cEl, c) {
    const g = cEl.getContext('2d'), W = cEl.width, H = cEl.height;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#387588');
    bg.addColorStop(1, '#123757');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);

    const key = resolveSpriteKey(c.sprite || (c.kind === 'building' ? (c.structure || c.id) : (c.kind === 'unit' ? c.unit : c.id)), LOCAL_OWNER);
    if (hasImg(key)) {
      if (c.kind !== 'unit' && c.kind !== 'building') {
        const im = IMG[key], s = Math.max(W / im.naturalWidth, H / im.naturalHeight) * 1.06;
        const w = im.naturalWidth * s, h = im.naturalHeight * s;
        drawImgResampled(g, im, (W - w) / 2, (H - h) / 2, w, h, key, 1, false);
        return;
      }
      const im = IMG[key], s = Math.min((W - 14) / im.naturalWidth, (H - 8) / im.naturalHeight) * (c.kind === 'building' ? BLDG_CARD_SCALE : (c.titan || c.bType === 'titan' ? 1 : 0.5));
      const w = im.naturalWidth * s, h = im.naturalHeight * s;
      if (c.kind === 'unit') {
        g.imageSmoothingEnabled = false;
        g.drawImage(im, Math.round((W - w) / 2), Math.round((H - h) / 2), Math.round(w), Math.round(h));
      } else {
        drawImgResampled(g, im, (W - w) / 2, H - h - 4, w, h, key, 1, false);
      }
      return;
    }

    if (c.kind === 'building') {
      const tc = teamCols(LOCAL_OWNER), h = ['watchtower','spire','monolith','clockwork','goblin_totem','goblintotem'].includes(c.id) || c.range ? 30 : 22;
      g.save(); g.translate(W / 2, H - 14); g.scale(BLDG_CARD_SCALE, BLDG_CARD_SCALE); g.translate(-W / 2, 14 - H);
      if (c.id === 'airship_yard') {
        g.fillStyle = '#5e4028'; g.fillRect(W/2 - 20, H - 30, 40, 16);
        g.fillStyle = '#cbd5e1'; g.beginPath(); g.ellipse(W/2 + 2, 26, 18, 9, 0, 0, Math.PI*2); g.fill();
        g.fillStyle = tc.main; g.fillRect(W/2 - 12, 24, 28, 4);
      } else if (c.id === 'quarry') {
        g.fillStyle = '#475569'; g.fillRect(W/2 - 18, H - 32, 36, 18);
        g.fillStyle = '#94a3b8'; g.fillRect(W/2 - 14, H - 38, 16, 12);
        g.fillStyle = '#cbd5e1'; g.fillRect(W/2 + 2, H - 28, 12, 10);
      } else {
        g.fillStyle = c.id === 'monolith' || c.id === 'wizardhome' ? '#5b21b6' : '#36485e'; g.fillRect(W/2 - 18, H - 14 - h, 36, h);
        g.fillStyle = '#5b7594'; g.fillRect(W/2 - 15, H - 16 - h, 30, 7);
        g.fillStyle = c.rare ? '#f5c451' : tc.glow; g.fillRect(W/2 - 5, H - 10 - h, 10, 8);
      }
      g.restore();
    } else if (c.kind === 'unit') {
      const cnt = Math.min(3, c.count || 1);
      const k = c.titan || c.bType === 'titan' ? 1 : 0.5;
      g.save(); g.translate(W / 2, H / 2); g.scale(k, k); g.translate(-W / 2, -H / 2);
      for (let i = 0; i < cnt; i++) {
        drawUnit(g, { owner:LOCAL_OWNER, unitId:c.unit, facing:1, walkPhase:0 }, { r:9, sz: c.unit === 'airship' ? 42 : (c.titan ? 48 : 34), ap:true, sprite: c.sprite }, W/2 + (i - (cnt-1)/2)*28, c.unit === 'airship' ? H - 14 : H - 18);
      }
      g.restore();
    } else {
      g.fillStyle = c.raiseVal ? '#a3e635' : (c.craterVal ? '#d97706' : (c.spellEffect === 'convert' ? '#c084fc' : (c.id === 'pot_of_greed' || c.spellEffect === 'draw' ? '#22c55e' : (c.id === 'frost_nova' || c.freeze ? '#67e8f9' : (c.id === 'chronomancer' || c.spellEffect === 'chrono' ? '#c4b5fd' : (c.id === 'barrage' || c.spellEffect === 'damage' ? '#fb7185' : (c.id === 'banner' || c.spellEffect === 'buff' ? '#f5c451' : '#4ade80')))))));
      g.fillRect(W / 2 - 12, 18, 24, 24);
    }
  }

  return {
    ISO_W, ISO_H, ELEV_PX, hasFreezeCube: true, getIcon, getSpriteVer, setTextureDropper,
    setBuildingStyle, setPlayerStyles, setSpriteLoadHandler,
    setGrid, getWorldSize, setLocalOwner, setHeights, registerSprites,
    spriteAspect: (k, owner = LOCAL_OWNER) => { const rk = resolveSpriteKey(k, owner); return hasImg(rk) ? IMG[rk].naturalHeight / IMG[rk].naturalWidth : null; },
    gridToIso, isoToGrid, buildProps, drawProp, buildTerrain, drawTerrain, drawElevBlock, drawElevSlot, getVisibleChunks,
    drawIsoPoly, drawIsoEllipse, drawMapTower, drawPortal, drawChest, drawBuilding, drawUnit, paintCardArt, invalidateArea, terrainReady
  };
})();