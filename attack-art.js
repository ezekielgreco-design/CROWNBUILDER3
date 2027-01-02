// attack-art.js — drawing only, no imports. Load with <script src="attack-art.js"></script> after art.js.
// x, y = the ground point in your world drawing space (what isoPos returns). angle = world-space radians.
// t = seconds since the attack started.
window.ATTACK_ART = (() => {
const TILE = 20, isoPos = (gx, gy) => ({ x:(gx - gy) * 14, y:(gx + gy) * 7 });
const screenAngle = a => Math.atan2((Math.cos(a) + Math.sin(a)) * 0.5, Math.cos(a) - Math.sin(a));

// shot drawing: +x is forward
const WEAPONS = { // silhouette, energy colour
  dagger: ['#22d3ee', [9,0, 5,-1.5, -1,-1.8, -1,-3.6, -2.6,-3.6, -2.6,-1, -6.5,-1, -7,-1.9, -9,-1.4, -9,1.4, -7,1.9, -6.5,1, -2.6,1, -2.6,3.6, -1,3.6, -1,1.8, 5,1.5]],
  spear: ['#f59e0b', [21,0, 16,-2.6, 11,-2.4, 8,-.9, 7,-2, 5.5,-2, 5.5,-.8, -19,-.8, -21,0, -19,.8, 5.5,.8, 5.5,2, 7,2, 8,.9, 11,2.4, 16,2.6]],
  axe: ['#ef4444', [-14,-1.8, -12,-1, 3,-1.1, 3,-2.5, 0,-7, -1,-10.5, 4,-9, 9,-9.8, 13,-7, 11,-4, 8,-2.5, 8,-1.1, 10,-1, 10,1, 8,1.1, 7,1.2, 6,4.8, 3.5,1.1, -12,1, -14,1.8]]
};
function shotPath(ctx, pts, x, y, a, size) {
  const c = Math.cos(a) * size, n = Math.sin(a) * size;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i += 2) ctx[i ? 'lineTo' : 'moveTo'](x + pts[i] * c - pts[i+1] * n, y + pts[i] * n + pts[i+1] * c);
  ctx.closePath();
}
function weapon(kind) {
  return (ctx, x, y, s, a) => {
    const [color, pts] = WEAPONS[kind];
    shotPath(ctx, pts, x, y, a, 0.5);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color; ctx.globalAlpha = 0.3; ctx.lineWidth = 4.5; ctx.stroke(); // soft halo
    ctx.globalAlpha = 1; ctx.lineWidth = 2.2; ctx.stroke(); // the bigger coloured copy
    ctx.fillStyle = '#ffffff'; ctx.fill();
  };
}
// the same hexagon-with-a-lid cube as the big unit projectiles
function shotCube(ctx, x, y, r, body, face, alpha = 1) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = body; shotPath(ctx, [0,-1, 1,-.5, 1,.5, 0,1, -1,.5, -1,-.5], x, y, 0, r); ctx.fill();
  ctx.fillStyle = face; shotPath(ctx, [0,-1, 1,-.5, 0,0, -1,-.5], x, y, 0, r); ctx.fill();
}
function orbiting(ctx, x, y, r, t, count, body, face, head) {
  const sats = Array.from({ length:count }, (_, i) => t * 9 + i * Math.PI * 2 / count);
  const draw = front => { for (const p of sats) if ((Math.sin(p) > 0) === front) shotCube(ctx, x + Math.cos(p) * r * 1.5, y + Math.sin(p) * r * 0.7, r * 0.4, body, face); };
  draw(false); head(); draw(true);
}
// squares shed behind the head, shrinking and fading
function trail(ctx, x, y, a, t, n, gap, r, body, face, spread) {
  for (let i = n; i >= 1; i--) {
    const k = i / (n + 1), w = Math.sin(t * 14 - i * 1.9) * spread * k;
    shotCube(ctx, x - Math.cos(a) * i * gap - Math.sin(a) * w, y - Math.sin(a) * i * gap + Math.cos(a) * w, r * (1 - k * 0.7), body, face, 1 - k * 0.75);
  }
}

const DRAW = {
  dagger: weapon('dagger'), spear: weapon('spear'), axe: weapon('axe'),
  comet(ctx, x, y, s, a) {
    trail(ctx, x, y, a, s.t, 5, 6, 5, '#f97316', '#fdba74', 2);
    orbiting(ctx, x, y, 6, s.t, 2, '#fbbf24', '#fef3c7', () => shotCube(ctx, x, y, 6, '#fb923c', '#fed7aa'));
  },
  meteor(ctx, x, y, s, a) {
    trail(ctx, x, y, a, s.t, 7, 8, 7, '#dc2626', '#f97316', 5);
    orbiting(ctx, x, y, 9, s.t, 4, '#f97316', '#fde047', () => {
      shotCube(ctx, x, y, 9, '#7f1d1d', '#ef4444'); shotCube(ctx, x, y + 1, 4, '#fbbf24', '#fffbeb');
    });
  },
  frost(ctx, x, y, s, a) {
    trail(ctx, x, y, a, s.t, 6, 6.5, 5, '#38bdf8', '#e0f2fe', 4);
    shotCube(ctx, x, y, 6, '#7dd3fc', '#f0f9ff');
  },
  // energy slash: a jagged wall of light standing on the ground plane
  wave(ctx, x, y, s) {
    const R = s.r * 1.1, fade = Math.min(1, (1 - s.t) * 3), rise = Math.min(1, s.t * 6), tick = Math.floor(s.t * 24);
    const o = isoPos(s.x / TILE, s.y / TILE, 0), noise = i => { const v = Math.sin(i * 91.7 + tick * 47.3) * 4375.5; return v - Math.floor(v); };
    const ground = (i, back = 0) => {
      const ang = s.a + (i / 9 - 1) * 1.3, rad = R - back;
      const p = isoPos((s.x + Math.cos(ang) * rad - Math.cos(s.a) * R * 0.7) / TILE, (s.y + Math.sin(ang) * rad - Math.sin(s.a) * R * 0.7) / TILE, 0);
      return [p.x + x - o.x, p.y + y + 12 - o.y];
    };
    const all = Array.from({ length:19 }, (_, i) => i);
    const height = i => (8 + s.r * 0.55) * rise * Math.sin(Math.PI * i / 18) * (i % 2 ? 1.35 + noise(i) * 0.5 : 0.8);
    const path = pts => { ctx.beginPath(); pts.forEach(([px, py], i) => ctx[i ? 'lineTo' : 'moveTo'](px, py)); };
    const flame = (scale, back, color, alpha) => {
      const top = all.map(i => { const [px, py] = ground(i, back); return [px, py - height(i) * scale]; });
      path([...all.map(i => ground(i, back)), ...top.reverse()]);
      ctx.closePath(); ctx.globalAlpha = alpha * fade; ctx.fillStyle = color; ctx.fill();
    };
    flame(1.25, 10, '#ea580c', 0.35);
    flame(1, 0, '#ea580c', 0.9);
    flame(0.65, 0, '#fbbf24', 1);
    flame(0.3, 0, '#fffbeb', 1);
    ctx.globalAlpha = fade; ctx.lineJoin = 'miter'; ctx.strokeStyle = '#fffbeb';
    ctx.lineWidth = 2.5; path(all.map(i => ground(i, -1))); ctx.stroke(); // hot line on the ground
    ctx.lineWidth = 1; path(all.map(i => { const [px, py] = ground(i); return [px, py - height(i) * (0.35 + noise(i + 5) * 0.6)]; })); ctx.stroke(); // crackle
    for (let i = 0; i < 10; i++) { // sparks rising as cubes
      const k = (s.t * 2.5 + i * 0.37) % 1, [px, py] = ground((i * 7) % 17 + 1, k * 14);
      shotCube(ctx, px, py - 8 - k * 26, 2.4 * (1 - k), '#fbbf24', '#fffbeb', (1 - k) * fade);
    }
  },
  // top-down four-point throwing star with a ring in the middle
  shuriken(ctx, x, y, s) {
    const spin = s.t * 20;
    const at = (i, r) => [x + Math.cos(spin + i * Math.PI / 4) * r, y + Math.sin(spin + i * Math.PI / 4) * r];
    const poly = pts => { ctx.beginPath(); pts.forEach(([px, py], i) => ctx[i ? 'lineTo' : 'moveTo'](px, py)); ctx.closePath(); };
    const outline = Array.from({ length:8 }, (_, i) => at(i, i % 2 ? 4.6 : 12));
    ctx.globalAlpha = 1; ctx.lineJoin = 'miter';
    poly(outline); ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 2.4; ctx.stroke();
    ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.fillStyle = '#cbd5e1'; // one shaded facet per blade
    for (let i = 0; i < 8; i += 2) { poly([[x, y], at(i, 12), at(i + 1, 4.6)]); ctx.fill(); }
    ctx.beginPath(); ctx.arc(x, y, 3.2, 0, Math.PI * 2); ctx.fillStyle = '#0e1424'; ctx.fill();
    ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 1.1; ctx.stroke();
  },
  // clean block head with a jaw, small enough to sit inside its purple flame
  skull(ctx, x, y, s, a) {
    const cy = y + Math.sin(s.t * 12), flip = Math.cos(a) < 0 ? -1 : 1, chomp = Math.max(0, Math.sin(s.t * 14)) * 1.2;
    trail(ctx, x, cy, a, s.t, 9, 4.8, 8, '#7e22ce', '#c084fc', 6);
    shotCube(ctx, x, cy, 9.5 + Math.sin(s.t * 20) * 0.6, '#7e22ce', '#a855f7', 0.75); // the flame around the head
    // u runs across the face, v down it, d back into the head; shared axes keep every edge parallel
    const face = (color, pts) => {
      ctx.fillStyle = color; ctx.beginPath();
      pts.forEach(([u, v, d = 0], i) => ctx[i ? 'lineTo' : 'moveTo'](x + (u - d * 2.4 + 1.2) * flip, cy + v - u * 0.1 - d * 1.9 + 0.5));
      ctx.closePath(); ctx.fill();
    };
    const rect = (color, u0, u1, v0, v1) => face(color, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
    ctx.globalAlpha = 1;
    face('#ffffff', [[-4,-4], [4,-4], [4,-4,1], [-4,-4,1]]);
    face('#a79bd6', [[-4,-4], [-4,-4,1], [-4,2.5,1], [-4,2.5]]);
    face('#a79bd6', [[-2,2.5], [-2,2.5,0.4], [-2,5+chomp,0.4], [-2,5+chomp]]);
    rect('#e4defa', -4, 4, -4, 2.5);
    rect('#e4defa', -2, 2, 2.4, 5 + chomp);
    rect('#1e0f3d', -2.7, -1, -1.9, 0.9);
    rect('#1e0f3d', 1, 2.7, -1.9, 0.9);
  }
};


// speed (world units/s), hit radius, life (s), pierce, burst radius, radius growth per second
const SHOTS = {
  dagger:{ spd:420, r:6, life:0.6 }, spear:{ spd:480, r:7, life:0.8, pierce:true }, axe:{ spd:230, r:11, life:1.1, pierce:true },
  shuriken:{ spd:440, r:7, life:0.7, pierce:true }, comet:{ spd:250, r:9, life:1.3, burst:45 }, meteor:{ spd:0, r:0, life:0.6, burst:60 },
  frost:{ spd:340, r:8, life:0.9, pierce:true }, wave:{ spd:220, r:18, life:1, pierce:true, grow:34 }, skull:{ spd:190, r:9, life:2.4, homing:true }
};

// one projectile at its current position; for meteor, x, y is where it lands
function drawShot(ctx, kind, x, y, angle, t) {
  let px = x, py = y - 12, a = screenAngle(angle);
  if (kind === 'axe') a = t * 18;
  if (kind === 'meteor') { const left = Math.max(0, 1 - t / SHOTS.meteor.life); px -= left * 90; py -= left * 180; a = Math.atan2(2, 1); }
  ctx.save();
  DRAW[kind](ctx, px, py, { t, x:0, y:0, a:angle, r:SHOTS[kind].r + (SHOTS[kind].grow || 0) * t }, a);
  ctx.restore();
}

// flip alternates the swing direction; the swing lasts 0.18 s
function drawSlash(ctx, x, y, angle, t, { diamond = false, flip = false } = {}) {
  if (t >= 0.18) return;
  const fx = { diamond, sweep:flip ? -1 : 1, squash:flip ? 0.57 : 0.79, arc:1.25, R:36 };
  const p = { x, y }, k = t / 0.18, head = 1 - (1 - k) ** 4, tail = k ** 1.4, fade = 1 - k * k;
  const c = Math.cos(screenAngle(angle)), s = Math.sin(screenAngle(angle));
  const point = (n, r) => { // n runs 0..1 along the swing
    const a = fx.sweep * fx.arc * (2 * n - 1), lx = Math.cos(a) * r, ly = Math.sin(a) * r * fx.squash;
    return [p.x + lx * c - ly * s, p.y - 11 + lx * s + ly * c];
  };
  const poly = (pts, color, alpha) => {
    ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.beginPath();
    pts.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y));
    ctx.closePath(); ctx.fill();
  };
  // crescent that is razor thin at the tail and fullest just behind the tip
  const blade = (r, thick, color, alpha) => {
    const outer = [], inner = [];
    for (let i = 0; i <= 16; i++) {
      const m = i / 16, n = tail + (head - tail) * m;
      outer.push(point(n, r));
      inner.unshift(point(n, r - thick * Math.sin(Math.PI * m ** 1.8)));
    }
    poly([...outer, ...inner], color, alpha);
  };
  const star = ([x, y], size, color, alpha) =>
    poly([[x - size, y], [x - 1, y - 1], [x, y - size], [x + 1, y - 1], [x + size, y], [x + 1, y + 1], [x, y + size], [x - 1, y + 1]], color, alpha);
  ctx.save();
  blade(fx.R + 2, 12, '#ea580c', 0.3 * fade); // ember glow
  blade(fx.R, 7, '#fbbf24', fade);
  blade(fx.R, 2.5, '#fffbeb', fade);
  blade(fx.R - 8, 2, '#fde68a', 0.6 * fade); // inner echo line
  if (fx.diamond) { // the sparkles belong to Diamond Blade
    star(point(head, fx.R), 7 * fade, '#fffbeb', fade);
    for (let i = 0; i < 4; i++) star(point(head - i * 0.14, fx.R + 3 + k * (6 + i * 3)), 2.5 * fade, '#fcd34d', fade);
  }
  ctx.restore();
}

// one ring of orbiting orbs around x, y
function drawOrbs(ctx, x, y, t, { count = 3, radius = 40, size = 10, color = '#c084fc', trail = false, reverse = false } = {}) {
  ctx.save();
  for (let i = 0; i < count; i++) for (let k = trail ? 4 : 0; k >= 0; k--) {
    const a = t * (reverse ? -3 : 3) + i * Math.PI * 2 / count - k * (reverse ? -0.16 : 0.16);
    const q = isoPos(Math.cos(a) * radius / TILE, Math.sin(a) * radius / TILE);
    ctx.globalAlpha = 1 - k * 0.2; ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(x + q.x, y - 10 + q.y, (5 - k * 0.7) * size / 10, 0, Math.PI * 2); ctx.fill();
    if (!k) { ctx.fillStyle = '#fff'; ctx.fillRect(x + q.x - 1, y - 11 + q.y, 2, 2); }
  }
  ctx.restore();
}

// the comet and meteor impact; radius is in world units, lasts 0.35 s
function drawBurst(ctx, x, y, radius, t) {
  if (t >= 0.35) return;
  const r = radius * (0.4 + 0.6 * t / 0.35);
  ctx.save(); ctx.globalAlpha = 1 - t / 0.35; ctx.strokeStyle = '#fb923c'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.ellipse(x, y, r * 0.99, r * 0.495, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
}

return { SHOTS, drawShot, drawSlash, drawOrbs, drawBurst };
})();
