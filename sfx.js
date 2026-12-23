// sfx.js — Procedural Web Audio Synthesizer with Camera-Focused Spatial Attenuation
window.SFX = (() => {
  let ac = null, master = null, muted = false;
  let camCX = 0, camCY = 0, viewW = 1200, viewH = 700;
  const lastAt = {};

  const COOLDOWN = {
    hit: 65, bow: 75, boom: 95, heal: 350, spawn: 240, destroy: 120, frost: 160
  };

  function ensure() {
    if (muted) return false;
    if (!ac) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return false;
      ac = new Ctx();
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      master = ac.createGain();
      master.gain.value = 0.42;
      master.connect(comp);
      comp.connect(ac.destination);
    }
    if (ac.state === 'suspended') ac.resume();
    return ac.state === 'running';
  }

  window.addEventListener('pointerdown', ensure, { passive: true });
  window.addEventListener('keydown', ensure, { passive: true });

  function setCamera(cx, cy, vw, vh) { camCX = cx; camCY = cy; viewW = vw; viewH = vh; }
  function toggleMute() {
    muted = !muted;
    if (master && ac) master.gain.setValueAtTime(muted ? 0 : 0.42, ac.currentTime);
    return muted;
  }

  function tone(freq0, freq1, dur, type, vol, pan = 0, delay = 0) {
    if (!ensure() || vol <= 0.01) return;
    const t0 = ac.currentTime + delay;
    const osc = ac.createOscillator(), g = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq0, t0);
    if (freq1 !== freq0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, freq1), t0 + dur);
    g.gain.setValueAtTime(0.001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    if (ac.createStereoPanner) {
      const p = ac.createStereoPanner();
      p.pan.value = Math.max(-0.75, Math.min(0.75, pan));
      osc.connect(g); g.connect(p); p.connect(master);
    } else {
      osc.connect(g); g.connect(master);
    }
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }

  function noise(dur, filterFreq, q, vol, pan = 0) {
    if (!ensure() || vol <= 0.01) return;
    const len = Math.floor(ac.sampleRate * dur);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource(); src.buffer = buf;
    const flt = ac.createBiquadFilter(); flt.type = 'lowpass'; flt.frequency.value = filterFreq; flt.Q.value = q;
    const g = ac.createGain(), t0 = ac.currentTime;
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    if (ac.createStereoPanner) {
      const p = ac.createStereoPanner();
      p.pan.value = Math.max(-0.75, Math.min(0.75, pan));
      src.connect(flt); flt.connect(g); g.connect(p); p.connect(master);
    } else {
      src.connect(flt); flt.connect(g); g.connect(master);
    }
    src.start(t0);
  }

  function trigger(kind, vol, pan) {
    const jitter = 0.88 + Math.random() * 0.24;
    if (kind === 'hit') {
      tone(320 * jitter, 110, 0.07, 'triangle', 0.22 * vol, pan);
      noise(0.04, 1800, 1, 0.14 * vol, pan);
    } else if (kind === 'bow') {
      tone(640 * jitter, 280, 0.09, 'sine', 0.18 * vol, pan);
      noise(0.05, 3200, 1.5, 0.08 * vol, pan);
    } else if (kind === 'boom') {
      tone(140 * jitter, 36, 0.28, 'sine', 0.45 * vol, pan);
      noise(0.24, 650, 1.2, 0.36 * vol, pan);
    } else if (kind === 'frost') {
      tone(1200, 620, 0.25, 'sine', 0.25 * vol, pan);
      tone(1760, 980, 0.22, 'triangle', 0.18 * vol, pan, 0.04);
      noise(0.20, 4200, 2, 0.15 * vol, pan);
    } else if (kind === 'heal') {
      tone(523, 659, 0.16, 'sine', 0.14 * vol, pan);
      tone(784, 988, 0.18, 'sine', 0.11 * vol, pan, 0.06);
    } else if (kind === 'spawn') {
      tone(165 * jitter, 95, 0.12, 'triangle', 0.16 * vol, pan);
    } else if (kind === 'destroy') {
      tone(110, 42, 0.25, 'sawtooth', 0.28 * vol, pan);
      noise(0.26, 900, 1, 0.30 * vol, pan);
    } else if (kind === 'place') {
      tone(210, 130, 0.10, 'triangle', 0.32 * vol, pan);
      tone(420, 540, 0.08, 'sine', 0.18 * vol, pan, 0.03);
    } else if (kind === 'levelup') {
      tone(440, 554, 0.12, 'triangle', 0.28 * vol, pan);
      tone(659, 880, 0.18, 'triangle', 0.26 * vol, pan, 0.07);
    }
  }

  function playAt(kind, ix, iy) {
    if (muted) return;
    const now = performance.now();
    const cd = COOLDOWN[kind] || 40;
    if (now - (lastAt[kind] || 0) < cd) return;

    const dx = ix - camCX, dy = iy - camCY;
    const maxD = Math.hypot(viewW, viewH) * 0.62;
    const d = Math.hypot(dx, dy);
    if (d >= maxD) return;

    const norm = Math.max(0, (d - maxD * 0.18) / (maxD * 0.82));
    const vol = Math.pow(1 - norm, 2.2);
    if (vol < 0.03) return;

    lastAt[kind] = now;
    const pan = dx / (Math.max(200, viewW) * 0.5);
    trigger(kind, vol, pan);
  }

  function playUI(kind) {
    if (muted) return;
    if (kind === 'draw') {
      noise(0.06, 2600, 1, 0.12, 0);
      tone(420, 620, 0.06, 'sine', 0.12, 0);
    } else if (kind === 'buy') {
      tone(784, 784, 0.07, 'sine', 0.20, 0);
      tone(1046, 1175, 0.14, 'sine', 0.22, 0, 0.06);
    } else if (kind === 'reroll') {
      tone(340, 520, 0.08, 'triangle', 0.15, 0);
    } else if (kind === 'order') {
      tone(520, 640, 0.05, 'sine', 0.10, 0);
    } else if (kind === 'waveStart') {
      tone(196, 262, 0.20, 'triangle', 0.24, 0);
      tone(294, 392, 0.26, 'triangle', 0.26, 0, 0.13);
    } else if (kind === 'tierUp') {
      tone(220, 294, 0.16, 'sawtooth', 0.14, 0);
      tone(330, 440, 0.24, 'sawtooth', 0.16, 0, 0.11);
    } else if (kind === 'chest') {
      [523, 659, 784, 1046].forEach((f, i) => tone(f, f, 0.18, 'triangle', 0.22, 0, i * 0.065));
    } else if (kind === 'win') {
      [523, 659, 784, 1046].forEach((f, i) => tone(f, f, 0.35, 'triangle', 0.26, 0, i * 0.10));
    } else if (kind === 'lose') {
      [330, 293, 247, 196].forEach((f, i) => tone(f, f * 0.96, 0.32, 'sawtooth', 0.16, 0, i * 0.14));
    }
  }

  return { setCamera, toggleMute, playAt, playUI };
})();