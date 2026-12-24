// glcanvas.js — the subset of CanvasRenderingContext2D that CROWNBREAK draws with, batched on WebGL2
export function createGLContext(cvs) {
  const gl = cvs.getContext('webgl2', { alpha: false, antialias: true });
  if (!gl) return null;
  const UNITS = 8, MAX = 60000, F = 9; // x y u v r g b a slot
  const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, '#version 300 es\n' + src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, `in vec2 p,t; in vec4 c; in float s; uniform vec2 res; out vec2 vt; out vec4 vc; flat out int vs;
    void main(){ gl_Position=vec4(p/res*vec2(2,-2)+vec2(-1,1),0,1); vt=t; vc=c; vs=int(s); }`));
  const pick = Array.from({ length: UNITS }, (_, i) => `if(vs==${i}) o=texture(tx[${i}],vt);`).join(' else ');
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `precision mediump float; in vec2 vt; in vec4 vc; flat in int vs; uniform sampler2D tx[${UNITS}]; out vec4 o;
    void main(){ ${pick} o*=vc; }`));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.uniform1iv(gl.getUniformLocation(prog, 'tx'), [...Array(UNITS).keys()]);
  const res = gl.getUniformLocation(prog, 'res'), buf = new Float32Array(MAX * F);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  [['p', 2, 0], ['t', 2, 2], ['c', 4, 4], ['s', 1, 8]].forEach(([n, size, off]) => {
    const a = gl.getAttribLocation(prog, n);
    gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, size, gl.FLOAT, false, F * 4, off * 4);
  });
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // premultiplied
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

  const cache = new Map();
  let n = 0, frame = 0, slots = [];
  const flush = () => {
    if (n) { gl.bufferData(gl.ARRAY_BUFFER, buf.subarray(0, n * F), gl.STREAM_DRAW); gl.drawArrays(gl.TRIANGLES, 0, n); }
    n = 0; slots = [];
  };
  function texture(src, smooth) {
    let e = cache.get(src);
    const ver = src._v || 0;
    if (!e || e.ver !== ver) {
      flush();
      if (!e) cache.set(src, e = { tex: gl.createTexture() });
      e.ver = ver; e.smooth = null;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, e.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    e.used = frame;
    let i = slots.indexOf(e);
    if (i < 0 || e.smooth !== smooth) {
      if (i < 0) { if (slots.length === UNITS) flush(); i = slots.push(e) - 1; } else flush(), i = slots.push(e) - 1;
      gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, e.tex);
      if (e.smooth !== smooth) {
        e.smooth = smooth;
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smooth ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST);
      }
    }
    return i;
  }
  const white = document.createElement('canvas'); white.width = white.height = 1;
  const wg = white.getContext('2d'); wg.fillStyle = '#fff'; wg.fillRect(0, 0, 1, 1);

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
  function tri(pts, uvs, col, slot) {
    if (n + 3 > MAX) { const keep = slots; flush(); slots = keep; }
    const a = col[3] * st.globalAlpha;
    for (let k = 0; k < 3; k++) buf.set([pts[k][0], pts[k][1], uvs[k][0], uvs[k][1], col[0] * a, col[1] * a, col[2] * a, a, slot], n++ * F);
  }
  const Z = [[0, 0], [0, 0], [0, 0]];
  const solid = (a, b, c, col) => tri([a, b, c], Z, col, texture(white, false));
  function quad(src, x, y, w, h, col, smooth) {
    const slot = texture(src, smooth), a = tp(x, y), b = tp(x + w, y), c = tp(x + w, y + h), d = tp(x, y + h);
    tri([a, b, c], [[0, 0], [1, 0], [1, 1]], col, slot);
    tri([a, c, d], [[0, 0], [1, 1], [0, 1]], col, slot);
  }
  // ear clipping, because some art polygons (wings etc.) are concave
  function fillPoly(pts, col) {
    const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const p = pts.slice(), area = p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0);
    for (let guard = p.length * 2; p.length > 2 && guard > 0; guard--) {
      let i = 0;
      for (; i < p.length; i++) {
        const a = p[(i + p.length - 1) % p.length], b = p[i], c = p[(i + 1) % p.length];
        if (cross(a, b, c) * area > 0 && !p.some(q => q !== a && q !== b && q !== c && cross(a, b, q) * area >= 0 && cross(b, c, q) * area >= 0 && cross(c, a, q) * area >= 0)) break;
      }
      if (i === p.length) i = 0;
      solid(p[(i + p.length - 1) % p.length], p[i], p[(i + 1) % p.length], col);
      p.splice(i, 1);
    }
  }
  function strokePath(pts, closed) {
    const col = rgba(st.strokeStyle), hw = st.lineWidth * Math.hypot(st.m[0], st.m[1]) / 2;
    for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      if (!l) continue;
      const ux = dx / l * hw, uy = dy / l * hw;
      const p = [a[0] - ux / 2 - uy, a[1] - uy / 2 + ux], q = [b[0] + ux / 2 - uy, b[1] + uy / 2 + ux];
      const r = [b[0] + ux / 2 + uy, b[1] + uy / 2 - ux], s = [a[0] - ux / 2 + uy, a[1] - uy / 2 - ux];
      solid(p, q, r, col); solid(p, r, s, col);
    }
  }
  const texts = new Map(), MAX_TEXTS = 600;
  function text(str, x, y, outline) {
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
      if (texts.size >= MAX_TEXTS) texts.delete(texts.keys().next().value);
      texts.set(key, t = { c, w: c.width / 2, h: c.height / 2, base: size * 1.2 + lw / 2, pad, inner: w - 4 - lw });
    }
    const align = st.textAlign, dx = t.pad + (align === 'center' ? t.inner / 2 : (align === 'right' || align === 'end') ? t.inner : 0);
    quad(t.c, x - dx, y - t.base, t.w, t.h, [1, 1, 1, 1], true);
  }

  const api = {
    save() { stack.push({ ...st, m: st.m.slice() }); },
    restore() { if (stack.length) st = stack.pop(); },
    setTransform(a, b, c, d, e, f) { st.m = [a, b, c, d, e, f]; },
    translate(x, y) { const p = tp(x, y); st.m[4] = p[0]; st.m[5] = p[1]; },
    scale(x, y) { st.m[0] *= x; st.m[1] *= x; st.m[2] *= y; st.m[3] *= y; },
    fillRect(x, y, w, h) { quad(white, x, y, w, h, rgba(st.fillStyle), false); },
    strokeRect(x, y, w, h) { strokePath([tp(x, y), tp(x + w, y), tp(x + w, y + h), tp(x, y + h)], true); },
    drawImage(im, x, y, w = im.width, h = im.height) { if (im.width && im.height) quad(im, x, y, w, h, [1, 1, 1, 1], st.imageSmoothingEnabled); },
    beginPath() { paths = []; cur = null; },
    moveTo(x, y) { paths.push(cur = { pts: [tp(x, y)], closed: false }); },
    lineTo(x, y) { if (cur) cur.pts.push(tp(x, y)); else api.moveTo(x, y); },
    closePath() { if (cur) cur.closed = true; },
    ellipse(x, y, rx, ry, rot, a0, a1, ccw) {
      let d = a1 - a0;
      if (Math.abs(d) < Math.PI * 2) { if (!ccw && d < 0) d += Math.PI * 2; if (ccw && d > 0) d -= Math.PI * 2; }
      const steps = Math.max(8, Math.min(48, Math.ceil(Math.max(rx, ry) * Math.abs(st.m[0]) / 2))), cr = Math.cos(rot), sr = Math.sin(rot);
      for (let i = 0; i <= steps; i++) {
        const a = a0 + d * i / steps, px = Math.cos(a) * rx, py = Math.sin(a) * ry;
        api.lineTo(x + px * cr - py * sr, y + px * sr + py * cr);
      }
    },
    arc(x, y, r, a0, a1, ccw) { api.ellipse(x, y, r, r, 0, a0, a1, ccw); },
    fill() { const col = rgba(st.fillStyle); for (const p of paths) fillPoly(p.pts, col); },
    stroke() { for (const p of paths) strokePath(p.pts, p.closed); },
    fillText(str, x, y) { text(str, x, y, false); },
    strokeText(str, x, y) { text(str, x, y, true); },
    measureText(s) { parser.font = st.font; return parser.measureText(s); },
    begin() {
      // never carry transparency or other state from one frame into the next
      stack.length = 0; st = { ...initial, m: [1, 0, 0, 1, 0, 0] }; paths = []; cur = null;
      gl.viewport(0, 0, cvs.width, cvs.height); gl.uniform2f(res, cvs.width, cvs.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
    flush() {
      flush(); frame++;
      // drop textures for chunks and labels that haven't been drawn lately
      if (frame % 300 === 0) for (const [k, e] of cache) if (frame - e.used > 300) { gl.deleteTexture(e.tex); cache.delete(k); }
    }
  };
  for (const k of Object.keys(st)) if (k !== 'm') Object.defineProperty(api, k, { get: () => st[k], set: v => {
    if (k === 'globalAlpha' && !(v >= 0 && v <= 1)) return; // real canvas ignores invalid values
    st[k] = v;
  } });
  return api;
}
