// glcanvas.js — Batched WebGL2 2D Context Subset with Context-Loss Recovery, Pre-Allocated VBO & Fast Quad Path
export function createGLContext(cvs) {
  const gl = cvs.getContext('webgl2', { alpha: false, antialias: true });
  if (!gl) return null;
  const UNITS = Math.min(16, Math.max(8, gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) || 8));
  const MAX = 60000, F = 9; // x y u v r g b a slot
  const buf = new Float32Array(MAX * F);
  const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, '#version 300 es\n' + src); gl.compileShader(s); return s; };

  let prog, res, vbo, lost = gl.isContextLost();
  // post effects: the frame is drawn off screen, then copied through a shader. Heavy dither and CRT are always on.
  const DITHER = [{ block:1, levels:256, crt:1 }]; // see-through lines only, no visible dither
  let dither = 0, post = null;
  // text and popups are held back during the post pass and drawn on top afterwards, so they stay sharp
  let holding = false, held = [];
  const cache = new Map();
  let n = 0, frame = 0, slots = [];

  const white = document.createElement('canvas'); white.width = white.height = 1;
  const wg = white.getContext('2d'); wg.fillStyle = '#fff'; wg.fillRect(0, 0, 1, 1);

  function initGL() {
    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, `in vec2 p,t; in vec4 c; in float s; uniform vec2 res; out vec2 vt; out vec4 vc; flat out int vs;
      void main(){ gl_Position=vec4(p/res*vec2(2,-2)+vec2(-1,1),0,1); vt=t; vc=c; vs=int(s); }`));
    const pick = Array.from({ length: UNITS }, (_, i) => `if(vs==${i}) o=texture(tx[${i}],vt);`).join(' else ');
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `precision mediump float; in vec2 vt; in vec4 vc; flat in int vs; uniform sampler2D tx[${UNITS}]; out vec4 o;
      void main(){ ${pick} o*=vc; }`));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
    gl.useProgram(prog);
    gl.uniform1iv(gl.getUniformLocation(prog, 'tx'), [...Array(UNITS).keys()]);
    res = gl.getUniformLocation(prog, 'res');
    vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, buf.byteLength, gl.STREAM_DRAW);
    [['p', 2, 0], ['t', 2, 2], ['c', 4, 4], ['s', 1, 8]].forEach(([name, size, off]) => {
      const a = gl.getAttribLocation(prog, name);
      gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, size, gl.FLOAT, false, F * 4, off * 4);
    });
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // premultiplied
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.clearColor(9 / 255, 17 / 255, 22 / 255, 1);
    cache.clear();
    n = 0; slots = [];
    post = null; // rebuilt on demand, also after a lost context
    return true;
  }

  if (!lost && !initGL()) return null;

  cvs.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    lost = true; n = 0; slots = []; cache.clear();
  });
  cvs.addEventListener('webglcontextrestored', () => {
    lost = !initGL();
  });

  function initPost() {
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, `void main(){ gl_Position=vec4(gl_VertexID==1?3.0:-1.0, gl_VertexID==2?3.0:-1.0, 0, 1); }`));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, `precision highp float; uniform sampler2D scene; uniform vec2 size; uniform float block, levels, crt; out vec4 o;
      float bayer2(vec2 a){ a=floor(a); return fract(a.x/2.0 + a.y*a.y*0.75); }
      float bayer4(vec2 a){ return bayer2(0.5*a)*0.25 + bayer2(a); }
      void main(){
        vec2 cell=floor(gl_FragCoord.xy/block);
        vec2 uv=(cell+0.5)*block/size;
        vec3 c=texture(scene, uv).rgb;
        float line = crt > 0.5 && mod(floor(gl_FragCoord.y), 3.0) < 1.0 ? 0.85 : 1.0;
        if (distance(c, vec3(9,17,22)/255.0) < 0.012) { o=vec4(c*line,1.0); return; } // keep the empty sky clean
        vec2 d=gl_FragCoord.xy/size-0.5;
        o=vec4(floor(c*(levels-1.0) + 0.5 + (bayer4(cell)-0.47)*0.7)/(levels-1.0), 1.0);
        o.rgb*=line;
      }`));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
    return { p, tex:gl.createTexture(), fbo:gl.createFramebuffer(), w:0, h:0,
      size:gl.getUniformLocation(p, 'size'), block:gl.getUniformLocation(p, 'block'), levels:gl.getUniformLocation(p, 'levels'), crt:gl.getUniformLocation(p, 'crt') };
  }

  // picks where this frame is drawn: the screen, or the off-screen texture for the post pass
  function bindTarget() {
    if (!(post ||= initPost())) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); return; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, post.fbo);
    if (post.w !== cvs.width || post.h !== cvs.height) {
      post.w = cvs.width; post.h = cvs.height;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, post.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, post.w, post.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, post.tex, 0);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
  }

  function present() {
    if (!post) return;
    const d = DITHER[dither];
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.BLEND);
    gl.useProgram(post.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, post.tex);
    gl.uniform2f(post.size, post.w, post.h);
    gl.uniform1f(post.block, d.block); // in canvas pixels; the browser scales the canvas up on sharp screens
    gl.uniform1f(post.levels, d.levels);
    gl.uniform1f(post.crt, d.crt || 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.useProgram(prog);
    gl.enable(gl.BLEND);
  }

  function drawHeld() {
    if (!held.length) return;
    const { m, globalAlpha } = st;
    holding = false;
    for (const [src, x, y, w, h, col, smooth, mip, hm, alpha] of held) {
      st.m = hm; st.globalAlpha = alpha;
      quad(src, x, y, w, h, col, smooth, mip);
    }
    held = []; st.m = m; st.globalAlpha = globalAlpha;
    flush();
  }

  const flush = () => {
    if (lost) { n = 0; slots = []; return; }
    if (n) {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, buf.subarray(0, n * F));
      gl.drawArrays(gl.TRIANGLES, 0, n);
      window.drawCalls = (window.drawCalls || 0) + 1;
    }
    n = 0; slots = [];
  };

  function dropTexture(src) {
    const e = cache.get(src);
    if (!e) return;
    if (!lost) {
      if (slots.includes(e)) flush();
      gl.deleteTexture(e.tex);
    }
    cache.delete(src);
  }

  function texture(src, smooth, mip = true) {
    if (lost) return 0;
    let e = cache.get(src);
    const ver = src._v || 0;
    if (!e || e.ver !== ver || (mip && !e.mip)) {
      flush();
      if (!e) cache.set(src, e = { tex: gl.createTexture() });
      e.ver = ver; e.smooth = null; e.mip = mip;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, e.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      if (mip) gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    e.used = frame;
    let i = slots.indexOf(e);
    if (i < 0 || e.smooth !== smooth) {
      if (i < 0) { if (slots.length === UNITS) flush(); i = slots.push(e) - 1; } else { flush(); i = slots.push(e) - 1; }
      gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, e.tex);
      if (e.smooth !== smooth) {
        e.smooth = smooth;
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smooth ? (e.mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR) : gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST);
      }
    }
    return i;
  }

  const parser = document.createElement('canvas').getContext('2d'), colors = new Map();
  const rgba = css => {
    let c = colors.get(css);
    if (!c) {
      parser.fillStyle = css;
      const s = parser.fillStyle;
      c = s[0] === '#' ? [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16) / 255).concat(1)
        : s.match(/[\d.]+/g).map((v, i) => i < 3 ? v / 255 : +v);
      if (colors.size > 500) colors.clear();
      colors.set(css, c);
    }
    return c;
  };

  let st = { m: [1, 0, 0, 1, 0, 0], globalAlpha: 1, fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, font: '10px sans-serif', textAlign: 'start', imageSmoothingEnabled: true };
  const stack = [], initial = { ...st };
  let paths = [], cur = null;
  const tp = (x, y) => { const m = st.m; return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; };

  function tri(ax, ay, bx, by, cx, cy, au, av, bu, bv, cu, cv, col, slot) {
    if (lost) return;
    if (n + 3 > MAX) { const keep = slots; flush(); slots = keep; }
    const a = col[3] * st.globalAlpha, r = col[0] * a, g = col[1] * a, b = col[2] * a;
    let o = n * F;
    buf[o] = ax; buf[o + 1] = ay; buf[o + 2] = au; buf[o + 3] = av; buf[o + 4] = r; buf[o + 5] = g; buf[o + 6] = b; buf[o + 7] = a; buf[o + 8] = slot;
    o += F;
    buf[o] = bx; buf[o + 1] = by; buf[o + 2] = bu; buf[o + 3] = bv; buf[o + 4] = r; buf[o + 5] = g; buf[o + 6] = b; buf[o + 7] = a; buf[o + 8] = slot;
    o += F;
    buf[o] = cx; buf[o + 1] = cy; buf[o + 2] = cu; buf[o + 3] = cv; buf[o + 4] = r; buf[o + 5] = g; buf[o + 6] = b; buf[o + 7] = a; buf[o + 8] = slot;
    n += 3;
  }

  const solid = (ax, ay, bx, by, cx, cy, col) => tri(ax, ay, bx, by, cx, cy, 0, 0, 0, 0, 0, 0, col, texture(white, false, false));

  function quad(src, x, y, w, h, col, smooth, mip = true) {
    if (lost) return;
    if (holding && post) { held.push([src, x, y, w, h, col, smooth, mip, st.m.slice(), st.globalAlpha]); return; }
    const slot = texture(src, smooth, mip);
    const m = st.m, m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3], m4 = m[4], m5 = m[5];
    const x1 = x + w, y1 = y + h;
    const ax = m0 * x + m2 * y + m4, ay = m1 * x + m3 * y + m5;
    const bx = m0 * x1 + m2 * y + m4, by = m1 * x1 + m3 * y + m5;
    const cx = m0 * x1 + m2 * y1 + m4, cy = m1 * x1 + m3 * y1 + m5;
    const dx = m0 * x + m2 * y1 + m4, dy = m1 * x + m3 * y1 + m5;
    tri(ax, ay, bx, by, cx, cy, 0, 0, 1, 0, 1, 1, col, slot);
    tri(ax, ay, cx, cy, dx, dy, 0, 0, 1, 1, 0, 1, col, slot);
  }

  // Fast path for triangles & convex 4-point quads; ear clipping for concave / >4-point polygons
  function fillPoly(pts, col) {
    const len = pts.length;
    if (len < 3) return;
    if (len === 3) {
      solid(pts[0][0], pts[0][1], pts[1][0], pts[1][1], pts[2][0], pts[2][1], col);
      return;
    }
    // convex shapes (quads, hexagons) are a simple fan; ear clipping is only needed for concave ones
    const first = pts[0], last = pts[len - 1];
    const count = Math.abs(first[0] - last[0]) < 0.01 && Math.abs(first[1] - last[1]) < 0.01 ? len - 1 : len;
    let pos = false, neg = false;
    for (let i = 0; i < count; i++) {
      const a = pts[i], b = pts[(i + 1) % count], c = pts[(i + 2) % count];
      const turn = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (turn > 0) pos = true; else if (turn < 0) neg = true;
    }
    if (!(pos && neg)) {
      for (let i = 1; i < count - 1; i++) solid(first[0], first[1], pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], col);
      return;
    }
    const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const p = pts.slice(), area = p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0);
    for (let guard = p.length * 2; p.length > 2 && guard > 0; guard--) {
      let i = 0;
      for (; i < p.length; i++) {
        const a = p[(i + p.length - 1) % p.length], b = p[i], c = p[(i + 1) % p.length];
        if (cross(a, b, c) * area > 0 && !p.some(q => q !== a && q !== b && q !== c && cross(a, b, q) * area >= 0 && cross(b, c, q) * area >= 0 && cross(c, a, q) * area >= 0)) break;
      }
      if (i === p.length) i = 0;
      const a = p[(i + p.length - 1) % p.length], b = p[i], c = p[(i + 1) % p.length];
      solid(a[0], a[1], b[0], b[1], c[0], c[1], col);
      p.splice(i, 1);
    }
  }

  function strokePath(pts, closed) {
    const col = rgba(st.strokeStyle), hw = st.lineWidth * Math.hypot(st.m[0], st.m[1]) / 2;
    for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      if (!l) continue;
      const ux = dx / l * hw, uy = dy / l * hw;
      const px = a[0] - ux / 2 - uy, py = a[1] - uy / 2 + ux;
      const qx = b[0] + ux / 2 - uy, qy = b[1] + uy / 2 + ux;
      const rx = b[0] + ux / 2 + uy, ry = b[1] + uy / 2 - ux;
      const sx = a[0] - ux / 2 + uy, sy = a[1] - uy / 2 - ux;
      solid(px, py, qx, qy, rx, ry, col);
      solid(px, py, rx, ry, sx, sy, col);
    }
  }

  const texts = new Map(), MAX_TEXTS = 600;
  function text(str, x, y, outline) {
    if (lost) return;
    const style = outline ? st.strokeStyle : st.fillStyle, lw = outline ? st.lineWidth : 0;
    const key = [st.font, style, lw, outline ? st.lineJoin : '', str].join('|');
    let t = texts.get(key);
    if (t) {
      texts.delete(key);
      texts.set(key, t);
    } else {
      parser.font = st.font;
      const size = parseFloat(st.font.match(/([\d.]+)px/)[1]), w = Math.ceil(parser.measureText(str).width + lw) + 4, pad = 2 + lw / 2;
      const c = document.createElement('canvas'); c.width = w * 2; c.height = Math.ceil(size * 1.6 + lw) * 2;
      const g = c.getContext('2d'); g.scale(2, 2); g.font = st.font;
      if (outline) { g.strokeStyle = style; g.lineWidth = lw; g.lineJoin = st.lineJoin || 'miter'; g.strokeText(str, pad, size * 1.2 + lw / 2); }
      else { g.fillStyle = style; g.fillText(str, pad, size * 1.2); }
      if (texts.size >= MAX_TEXTS) {
        const oldKey = texts.keys().next().value, old = texts.get(oldKey);
        if (old?.c) dropTexture(old.c);
        texts.delete(oldKey);
      }
      texts.set(key, t = { c, w: c.width / 2, h: c.height / 2, base: size * 1.2 + lw / 2, pad, inner: w - 4 - lw });
    }
    const align = st.textAlign, dx = t.pad + (align === 'center' ? t.inner / 2 : (align === 'right' || align === 'end') ? t.inner : 0);
    const was = holding; holding = true;
    quad(t.c, x - dx, y - t.base, t.w, t.h, [1, 1, 1, 1], true, false);
    holding = was;
  }

  const api = {
    save() { stack.push({ ...st, m: st.m.slice() }); },
    restore() { if (stack.length) st = stack.pop(); },
    setTransform(a, b, c, d, e, f) { st.m = [a, b, c, d, e, f]; },
    translate(x, y) { const m = st.m; st.m[4] = m[0] * x + m[2] * y + m[4]; st.m[5] = m[1] * x + m[3] * y + m[5]; },
    scale(x, y) { st.m[0] *= x; st.m[1] *= x; st.m[2] *= y; st.m[3] *= y; },
    fillRect(x, y, w, h) { if (!lost) quad(white, x, y, w, h, rgba(st.fillStyle), false, false); },
    strokeRect(x, y, w, h) { if (!lost) strokePath([tp(x, y), tp(x + w, y), tp(x + w, y + h), tp(x, y + h)], true); },
    drawImage(im, x, y, w = im.width, h = im.height) { if (!lost && im.width && im.height) quad(im, x, y, w, h, [1, 1, 1, 1], st.imageSmoothingEnabled, true); },
    beginPath() { paths = []; cur = null; },
    moveTo(x, y) { const m = st.m; paths.push(cur = { pts: [[m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]], closed: false }); },
    lineTo(x, y) {
      const m = st.m, px = m[0] * x + m[2] * y + m[4], py = m[1] * x + m[3] * y + m[5];
      if (cur) cur.pts.push([px, py]); else paths.push(cur = { pts: [[px, py]], closed: false });
    },
    closePath() { if (cur) cur.closed = true; },
    ellipse(x, y, rx, ry, rot, a0, a1, ccw) {
      let d = a1 - a0;
      if (Math.abs(d) < Math.PI * 2) { if (!ccw && d < 0) d += Math.PI * 2; if (ccw && d > 0) d -= Math.PI * 2; }
      const steps = Math.max(2, Math.ceil(Math.abs(d) / (Math.PI / 3) - 0.001)), cr = Math.cos(rot), sr = Math.sin(rot);
      for (let i = 0; i <= steps; i++) {
        const a = a0 + d * i / steps, px = Math.cos(a) * rx, py = Math.sin(a) * ry;
        api.lineTo(x + px * cr - py * sr, y + px * sr + py * cr);
      }
    },
    arc(x, y, r, a0, a1, ccw) { api.ellipse(x, y, r, r, 0, a0, a1, ccw); },
    fill() { if (lost) return; const col = rgba(st.fillStyle); for (const p of paths) fillPoly(p.pts, col); },
    stroke() { if (lost) return; for (const p of paths) strokePath(p.pts, p.closed); },
    fillText(str, x, y) { text(str, x, y, false); },
    strokeText(str, x, y) { text(str, x, y, true); },
    measureText(s) { parser.font = st.font; return parser.measureText(s); },
    dropTexture,
    ditherModes: DITHER.length,
    setDither(mode) { dither = DITHER[mode] ? mode : 0; },
    holdText(on) { holding = on; },
    begin() {
      stack.length = 0; st = { ...initial, m: [1, 0, 0, 1, 0, 0] }; paths = []; cur = null; held = []; holding = false;
      if (gl.isContextLost()) { lost = true; return; }
      if (lost) return;
      bindTarget();
      gl.viewport(0, 0, cvs.width, cvs.height); gl.uniform2f(res, cvs.width, cvs.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
    flush() {
      if (lost || gl.isContextLost()) { n = 0; slots = []; return; }
      flush(); present(); drawHeld(); frame++;
      if (frame % 60 === 0) { console.log('draw calls per frame', ((window.drawCalls || 0) / 60).toFixed(1)); window.drawCalls = 0; }
      if (frame % 60 === 0) {
        for (const [k, e] of cache) if (frame - e.used > 180) { gl.deleteTexture(e.tex); cache.delete(k); }
      }
    }
  };
  for (const k of Object.keys(st)) if (k !== 'm') Object.defineProperty(api, k, { get: () => st[k], set: v => {
    if (k === 'globalAlpha' && !(v >= 0 && v <= 1)) return; // real canvas ignores invalid values
    st[k] = v;
  } });
  return api;
}