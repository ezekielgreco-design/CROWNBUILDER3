// glcanvas.js — Batched WebGL2 2D Context Subset with Pinned Atlases, LRU Slot Eviction, Pooled Paths & Text Cache
export function createGLContext(cvs) {
  const gl = cvs.getContext('webgl2', { alpha: false, antialias: true });
  if (!gl) return null;
  const UNITS = Math.min(16, Math.max(8, gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) || 8));
  const MAX = 60000, VBO_VERTS = MAX * 4, F = 9; // x y u v r g b a slot
  const buf = new Float32Array(MAX * F);
  const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, '#version 300 es\n' + src); gl.compileShader(s); return s; };

  let prog, res, vbo, vboOffset = 0, lost = gl.isContextLost();
  const DITHER = [{ block:1, levels:256, crt:1 }];
  let dither = 0, post = null;
  let holding = false;
  const heldPool = [];
  let heldLen = 0;
  const cache = new Map();
  let n = 0, frame = 0, texSeq = 0, slots = [];
  const WHITE_COL = [1, 1, 1, 1];

  const white = document.createElement('canvas'); white.width = white.height = 1;
  white._pin = true;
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
    gl.bufferData(gl.ARRAY_BUFFER, VBO_VERTS * F * 4, gl.STREAM_DRAW);
    vboOffset = 0;
    [['p', 2, 0], ['t', 2, 2], ['c', 4, 4], ['s', 1, 8]].forEach(([name, size, off]) => {
      const a = gl.getAttribLocation(prog, name);
      gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, size, gl.FLOAT, false, F * 4, off * 4);
    });
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.clearColor(9 / 255, 17 / 255, 22 / 255, 1);
    cache.clear();
    n = 0; slots = [];
    post = null;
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

  function restoreSlot0() {
    if (slots[0]) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, slots[0].tex);
    }
  }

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
        if (levels >= 255.0 || distance(c, vec3(9,17,22)/255.0) < 0.012) { o=vec4(c*line,1.0); return; }
        o=vec4(floor(c*(levels-1.0) + 0.5 + (bayer4(cell)-0.47)*0.7)/(levels-1.0), 1.0);
        o.rgb*=line;
      }`));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
    return { p, tex:gl.createTexture(), fbo:gl.createFramebuffer(), w:0, h:0,
      size:gl.getUniformLocation(p, 'size'), block:gl.getUniformLocation(p, 'block'), levels:gl.getUniformLocation(p, 'levels'), crt:gl.getUniformLocation(p, 'crt') };
  }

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
      restoreSlot0();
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
    gl.uniform1f(post.block, d.block);
    gl.uniform1f(post.levels, d.levels);
    gl.uniform1f(post.crt, d.crt || 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, null);
    restoreSlot0();
    gl.useProgram(prog);
    gl.enable(gl.BLEND);
  }

  const flushKeepSlots = () => {
    if (lost) { n = 0; return; }
    if (n) {
      if (vboOffset + n > VBO_VERTS) {
        gl.bufferData(gl.ARRAY_BUFFER, VBO_VERTS * F * 4, gl.STREAM_DRAW);
        vboOffset = 0;
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, vboOffset * F * 4, buf.subarray(0, n * F));
      gl.drawArrays(gl.TRIANGLES, vboOffset, n);
      vboOffset += n;
      window.drawCalls = (window.drawCalls || 0) + 1;
    }
    n = 0;
  };

  function drawHeld() {
    if (!heldLen) return;
    const sm = st.m, saved0 = sm[0], saved1 = sm[1], saved2 = sm[2], saved3 = sm[3], saved4 = sm[4], saved5 = sm[5];
    const savedA = st.globalAlpha;
    holding = false;
    for (let i = 0; i < heldLen; i++) {
      const h = heldPool[i], hm = h.m;
      sm[0] = hm[0]; sm[1] = hm[1]; sm[2] = hm[2];
      sm[3] = hm[3]; sm[4] = hm[4]; sm[5] = hm[5];
      st.globalAlpha = h.a;
      quadUV(h.src, h.x, h.y, h.w, h.h, h.u0, h.v0, h.u1, h.v1, h.col, h.smooth, h.mip);
    }
    heldLen = 0;
    sm[0] = saved0; sm[1] = saved1; sm[2] = saved2;
    sm[3] = saved3; sm[4] = saved4; sm[5] = saved5;
    st.globalAlpha = savedA;
    flushKeepSlots();
  }

  function dropTexture(src) {
    const e = cache.get(src);
    if (!e) return;
    if (!lost) {
      if (e.slot >= 0) {
        flushKeepSlots();
        slots[e.slot] = null;
        e.slot = -1;
      }
      gl.deleteTexture(e.tex);
    }
    cache.delete(src);
  }

  function texture(src, smooth, mip = true) {
    if (lost) return 0;
    let e = cache.get(src);
    const ver = src._v || 0;
    const needsCreate = !e;
    if (needsCreate) {
      e = { tex: gl.createTexture(), slot: -1, lastHit: 0, pin: !!src._pin, ver: -1, smooth: null, mip: false, used: 0 };
      cache.set(src, e);
    } else if (src._pin) {
      e.pin = true;
    }

    const needsUpload = e.ver !== ver || (mip && !e.mip);
    let i = e.slot;

    if (i < 0) {
      i = slots.indexOf(null);
      if (i < 0) {
        if (slots.length < UNITS) {
          i = slots.length;
          slots.push(null);
        } else {
          flushKeepSlots();
          let best = -1, bestHit = Infinity;
          for (let k = 0; k < slots.length; k++) {
            const s = slots[k];
            if (!s) { best = k; break; }
            if (!s.pin && s.lastHit < bestHit) { bestHit = s.lastHit; best = k; }
          }
          if (best < 0) {
            for (let k = 0; k < slots.length; k++) {
              if (slots[k].lastHit < bestHit) { bestHit = slots[k].lastHit; best = k; }
            }
            if (best < 0) best = 0;
          }
          if (slots[best]) slots[best].slot = -1;
          i = best;
        }
      }
      slots[i] = e;
      e.slot = i;
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, e.tex);
      if (needsUpload) {
        e.ver = ver; e.smooth = null; e.mip = mip;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
        if (mip) gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
    } else if (needsUpload) {
      flushKeepSlots();
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, e.tex);
      e.ver = ver; e.smooth = null; e.mip = mip;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      if (mip) gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    } else if (e.smooth !== smooth) {
      flushKeepSlots();
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, e.tex);
    }

    if (e.smooth !== smooth) {
      e.smooth = smooth;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, smooth ? (e.mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR) : gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST);
    }

    e.used = frame;
    e.lastHit = ++texSeq;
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

  let st = { m: [1, 0, 0, 1, 0, 0], globalAlpha: 1, fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineJoin: 'miter', font: '10px sans-serif', textAlign: 'start', imageSmoothingEnabled: true };
  const stackPool = [];
  let stackTop = 0;
  const initial = { ...st };

  const pathPool = [];
  let pathCount = 0, curPath = null;
  const earBuf = [];

  function tri(ax, ay, bx, by, cx, cy, au, av, bu, bv, cu, cv, col, slot) {
    if (lost) return;
    if (n + 3 > MAX) flushKeepSlots();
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

  function quadUV(src, x, y, w, h, u0, v0, u1, v1, col, smooth, mip = true) {
    if (lost) return;
    if (holding && post) {
      let rec = heldPool[heldLen];
      if (!rec) rec = heldPool[heldLen] = { src:null, x:0, y:0, w:0, h:0, u0:0, v0:0, u1:0, v1:0, col:null, smooth:true, mip:false, m:new Float32Array(6), a:1 };
      rec.src = src; rec.x = x; rec.y = y; rec.w = w; rec.h = h;
      rec.u0 = u0; rec.v0 = v0; rec.u1 = u1; rec.v1 = v1; rec.col = col; rec.smooth = smooth; rec.mip = mip;
      const sm = st.m, rm = rec.m;
      rm[0] = sm[0]; rm[1] = sm[1]; rm[2] = sm[2]; rm[3] = sm[3]; rm[4] = sm[4]; rm[5] = sm[5];
      rec.a = st.globalAlpha;
      heldLen++;
      return;
    }
    const slot = texture(src, smooth, mip);
    const m = st.m, m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3], m4 = m[4], m5 = m[5];
    const x1 = x + w, y1 = y + h;
    const ax = m0 * x + m2 * y + m4, ay = m1 * x + m3 * y + m5;
    const bx = m0 * x1 + m2 * y + m4, by = m1 * x1 + m3 * y + m5;
    const cx = m0 * x1 + m2 * y1 + m4, cy = m1 * x1 + m3 * y1 + m5;
    const dx = m0 * x + m2 * y1 + m4, dy = m1 * x + m3 * y1 + m5;
    tri(ax, ay, bx, by, cx, cy, u0, v0, u1, v0, u1, v1, col, slot);
    tri(ax, ay, cx, cy, dx, dy, u0, v0, u1, v1, u0, v1, col, slot);
  }
  const quad = (src, x, y, w, h, col, smooth, mip = true) => quadUV(src, x, y, w, h, 0, 0, 1, 1, col, smooth, mip);

  function fillPoly(pts, len, col) {
    if (len < 3) return;
    if (len === 3) {
      solid(pts[0], pts[1], pts[2], pts[3], pts[4], pts[5], col);
      return;
    }
    const firstX = pts[0], firstY = pts[1], lastX = pts[(len - 1) * 2], lastY = pts[(len - 1) * 2 + 1];
    const count = Math.abs(firstX - lastX) < 0.01 && Math.abs(firstY - lastY) < 0.01 ? len - 1 : len;
    if (count < 3) return;
    let pos = false, neg = false;
    for (let i = 0; i < count; i++) {
      const i0 = i * 2, i1 = ((i + 1) % count) * 2, i2 = ((i + 2) % count) * 2;
      const ax = pts[i0], ay = pts[i0 + 1], bx = pts[i1], by = pts[i1 + 1], cx = pts[i2], cy = pts[i2 + 1];
      const turn = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
      if (turn > 0) pos = true; else if (turn < 0) neg = true;
    }
    if (!(pos && neg)) {
      for (let i = 1; i < count - 1; i++) {
        const i0 = i * 2, i1 = (i + 1) * 2;
        solid(firstX, firstY, pts[i0], pts[i0 + 1], pts[i1], pts[i1 + 1], col);
      }
      return;
    }
    const cross = (ia, ib, ic) => {
      const ax = pts[ia * 2], ay = pts[ia * 2 + 1], bx = pts[ib * 2], by = pts[ib * 2 + 1], cx = pts[ic * 2], cy = pts[ic * 2 + 1];
      return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    };
    earBuf.length = count;
    let area = 0;
    for (let i = 0; i < count; i++) {
      earBuf[i] = i;
      const j = (i + 1) % count;
      area += pts[i * 2] * pts[j * 2 + 1] - pts[j * 2] * pts[i * 2 + 1];
    }
    for (let guard = earBuf.length * 2; earBuf.length > 2 && guard > 0; guard--) {
      const elen = earBuf.length;
      let i = 0;
      for (; i < elen; i++) {
        const ia = earBuf[(i + elen - 1) % elen], ib = earBuf[i], ic = earBuf[(i + 1) % elen];
        if (cross(ia, ib, ic) * area <= 0) continue;
        let hasInside = false;
        for (let k = 0; k < elen; k++) {
          const iq = earBuf[k];
          if (iq !== ia && iq !== ib && iq !== ic && cross(ia, ib, iq) * area >= 0 && cross(ib, ic, iq) * area >= 0 && cross(ic, ia, iq) * area >= 0) {
            hasInside = true; break;
          }
        }
        if (!hasInside) break;
      }
      if (i === elen) i = 0;
      const ia = earBuf[(i + elen - 1) % elen], ib = earBuf[i], ic = earBuf[(i + 1) % elen];
      solid(pts[ia * 2], pts[ia * 2 + 1], pts[ib * 2], pts[ib * 2 + 1], pts[ic * 2], pts[ic * 2 + 1], col);
      earBuf.splice(i, 1);
    }
  }

  function strokePath(pts, len, closed) {
    if (len < 2) return;
    const col = rgba(st.strokeStyle), hw = st.lineWidth * Math.hypot(st.m[0], st.m[1]) / 2;
    const segs = len - (closed ? 0 : 1);
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % len;
      const ax = pts[i * 2], ay = pts[i * 2 + 1], bx = pts[j * 2], by = pts[j * 2 + 1];
      const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy);
      if (!l) continue;
      const ux = dx / l * hw, uy = dy / l * hw;
      const px = ax - ux / 2 - uy, py = ay - uy / 2 + ux;
      const qx = bx + ux / 2 - uy, qy = by + uy / 2 + ux;
      const rx = bx + ux / 2 + uy, ry = by + uy / 2 - ux;
      const sx = ax - ux / 2 + uy, sy = ay - uy / 2 - ux;
      solid(px, py, qx, qy, rx, ry, col);
      solid(px, py, rx, ry, sx, sy, col);
    }
  }

  const texts = new Map(), MAX_TEXTS = 1200;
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
    quad(t.c, x - dx, y - t.base, t.w, t.h, WHITE_COL, true, false);
    holding = was;
  }

  const rectPts = new Float64Array(8);

  const api = {
    save() {
      let f = stackPool[stackTop];
      if (!f) f = stackPool[stackTop] = { m: [1, 0, 0, 1, 0, 0], globalAlpha: 1, fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineJoin: 'miter', font: '10px sans-serif', textAlign: 'start', imageSmoothingEnabled: true };
      const fm = f.m, sm = st.m;
      fm[0] = sm[0]; fm[1] = sm[1]; fm[2] = sm[2]; fm[3] = sm[3]; fm[4] = sm[4]; fm[5] = sm[5];
      f.globalAlpha = st.globalAlpha; f.fillStyle = st.fillStyle; f.strokeStyle = st.strokeStyle;
      f.lineWidth = st.lineWidth; f.lineJoin = st.lineJoin; f.font = st.font; f.textAlign = st.textAlign; f.imageSmoothingEnabled = st.imageSmoothingEnabled;
      stackTop++;
    },
    restore() {
      if (!stackTop) return;
      const f = stackPool[--stackTop], fm = f.m, sm = st.m;
      sm[0] = fm[0]; sm[1] = fm[1]; sm[2] = fm[2]; sm[3] = fm[3]; sm[4] = fm[4]; sm[5] = fm[5];
      st.globalAlpha = f.globalAlpha; st.fillStyle = f.fillStyle; st.strokeStyle = f.strokeStyle;
      st.lineWidth = f.lineWidth; st.lineJoin = f.lineJoin; st.font = f.font; st.textAlign = f.textAlign; st.imageSmoothingEnabled = f.imageSmoothingEnabled;
    },
    setTransform(a, b, c, d, e, f) { const m = st.m; m[0] = a; m[1] = b; m[2] = c; m[3] = d; m[4] = e; m[5] = f; },
    translate(x, y) { const m = st.m; m[4] = m[0] * x + m[2] * y + m[4]; m[5] = m[1] * x + m[3] * y + m[5]; },
    scale(x, y) { const m = st.m; m[0] *= x; m[1] *= x; m[2] *= y; m[3] *= y; },
    fillRect(x, y, w, h) { if (!lost) quad(white, x, y, w, h, rgba(st.fillStyle), false, false); },
    strokeRect(x, y, w, h) {
      if (lost) return;
      const m = st.m, m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3], m4 = m[4], m5 = m[5];
      const x1 = x + w, y1 = y + h;
      rectPts[0] = m0 * x + m2 * y + m4; rectPts[1] = m1 * x + m3 * y + m5;
      rectPts[2] = m0 * x1 + m2 * y + m4; rectPts[3] = m1 * x1 + m3 * y + m5;
      rectPts[4] = m0 * x1 + m2 * y1 + m4; rectPts[5] = m1 * x1 + m3 * y1 + m5;
      rectPts[6] = m0 * x + m2 * y1 + m4; rectPts[7] = m1 * x + m3 * y1 + m5;
      strokePath(rectPts, 4, true);
    },
    // fog: a repeating texture drawn as flat diamonds
    fogBegin(src) {
      if (lost) return 0;
      const slot = texture(src, true, true);
      gl.activeTexture(gl.TEXTURE0 + slot);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      return slot;
    },
    fogDiamond(slot, x, y, hw, hh, u, v, du, dv, a) {
      if (lost) return;
      if (n + 6 > MAX) flushKeepSlots();
      const t = st.m;
      const vert = (px, py, pu, pv) => {
        const o = n++ * F;
        buf[o] = t[0] * px + t[2] * py + t[4]; buf[o + 1] = t[1] * px + t[3] * py + t[5];
        buf[o + 2] = pu; buf[o + 3] = pv;
        buf[o + 4] = buf[o + 5] = buf[o + 6] = buf[o + 7] = a;
        buf[o + 8] = slot;
      };
      vert(x, y - hh, u, v - dv); vert(x + hw, y, u + du, v); vert(x, y + hh, u, v + dv);
      vert(x, y - hh, u, v - dv); vert(x, y + hh, u, v + dv); vert(x - hw, y, u - du, v);
    },
    drawImage(im, a, b, c, d, e, f, g, h) {
      if (lost || !im.width || !im.height) return;
      if (arguments.length >= 9) {
        const iw = im.width, ih = im.height;
        quadUV(im, e, f, g, h, a / iw, b / ih, (a + c) / iw, (b + d) / ih, WHITE_COL, st.imageSmoothingEnabled, true);
      } else {
        quad(im, a, b, c === undefined ? im.width : c, d === undefined ? im.height : d, WHITE_COL, st.imageSmoothingEnabled, true);
      }
    },
    beginPath() { pathCount = 0; curPath = null; },
    moveTo(x, y) {
      const m = st.m;
      let p = pathPool[pathCount];
      if (!p) p = pathPool[pathCount] = { pts: [], len: 0, closed: false };
      p.pts[0] = m[0] * x + m[2] * y + m[4];
      p.pts[1] = m[1] * x + m[3] * y + m[5];
      p.len = 1; p.closed = false;
      curPath = p; pathCount++;
    },
    lineTo(x, y) {
      const m = st.m, px = m[0] * x + m[2] * y + m[4], py = m[1] * x + m[3] * y + m[5];
      if (!curPath) {
        let p = pathPool[pathCount];
        if (!p) p = pathPool[pathCount] = { pts: [], len: 0, closed: false };
        p.len = 0; p.closed = false;
        curPath = p; pathCount++;
      }
      const o = curPath.len * 2;
      curPath.pts[o] = px; curPath.pts[o + 1] = py;
      curPath.len++;
    },
    closePath() { if (curPath) curPath.closed = true; },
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
    fill() {
      if (lost) return;
      const col = rgba(st.fillStyle);
      for (let i = 0; i < pathCount; i++) {
        const p = pathPool[i];
        fillPoly(p.pts, p.len, col);
      }
    },
    stroke() {
      if (lost) return;
      for (let i = 0; i < pathCount; i++) {
        const p = pathPool[i];
        strokePath(p.pts, p.len, p.closed);
      }
    },
    fillText(str, x, y) { text(str, x, y, false); },
    strokeText(str, x, y) { text(str, x, y, true); },
    measureText(s) { parser.font = st.font; return parser.measureText(s); },
    dropTexture,
    ditherModes: DITHER.length,
    setDither(mode) { dither = DITHER[mode] ? mode : 0; },
    holdText(on) { holding = on; },
    begin() {
      stackTop = 0;
      for (let i = 0; i < 6; i++) st.m[i] = initial.m[i];
      st.globalAlpha = initial.globalAlpha; st.fillStyle = initial.fillStyle; st.strokeStyle = initial.strokeStyle;
      st.lineWidth = initial.lineWidth; st.lineJoin = initial.lineJoin; st.font = initial.font; st.textAlign = initial.textAlign; st.imageSmoothingEnabled = initial.imageSmoothingEnabled;
      pathCount = 0; curPath = null; heldLen = 0; holding = false;
      if (gl.isContextLost()) { lost = true; return; }
      if (lost) return;
      bindTarget();
      gl.viewport(0, 0, cvs.width, cvs.height); gl.uniform2f(res, cvs.width, cvs.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
    flush() {
      if (lost || gl.isContextLost()) { n = 0; slots = []; return; }
      flushKeepSlots(); present(); drawHeld(); frame++;
      if (frame % 60 === 0) {
        window.drawCalls = 0;
        for (const [k, e] of cache) if (!e.pin && frame - e.used > 180) {
          if (e.slot >= 0) { slots[e.slot] = null; e.slot = -1; }
          gl.deleteTexture(e.tex); cache.delete(k);
        }
      }
    }
  };
  for (const k of Object.keys(st)) if (k !== 'm') Object.defineProperty(api, k, { get: () => st[k], set: v => {
    if (k === 'globalAlpha' && !(v >= 0 && v <= 1)) return;
    st[k] = v;
  } });
  return api;
}