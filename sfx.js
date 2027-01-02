// sfx.js — Procedural Web Audio Synthesizer with Camera-Focused Spatial Attenuation
window.SFX = (() => {
  let ac = null, master = null, muted = false;
  // slider positions, 0..1, remembered between visits when the browser allows it
  const saved = k => { try { const v = localStorage.getItem(k); return v === null ? 1 : Math.max(0, Math.min(1, Number(v) || 0)); } catch { return 1; } };
  const save = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  let sfxVol = saved('vol-sfx'), musicVol = saved('vol-music');
  muted = sfxVol === 0;
  let camCX = 0, camCY = 0, viewW = 1200, viewH = 700;
  const lastAt = {};

  const COOLDOWN = {
    hit: 65, bow: 75, boom: 95, heal: 350, spawn: 240, destroy: 120, frost: 160, tree: 120, rock: 120
  };

  function ensureCtx() {
    if (!ac) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return false;
      ac = new Ctx();
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      master = ac.createGain();
      master.gain.value = muted ? 0 : 0.42 * sfxVol;
      master.connect(comp);
      comp.connect(ac.destination);
    }
    if (ac.state === 'suspended') ac.resume();
    return ac.state === 'running';
  }
  const ensure = () => !muted && ensureCtx();

  // ---- Background music: assets/music.mp3 if present, otherwise the synth loop below ----
  const MUSIC_VOL = 0.24, BPM = 62, STEP = 60 / BPM / 4;
  const CHORDS = [ // MIDI notes, D dorian: Dm9, Bbmaj7, F add9, Cadd9
    [50, 57, 60, 64, 65], [46, 53, 57, 62, 65], [41, 53, 57, 60, 67], [48, 55, 60, 62, 64]
  ];
  // harp: chord tone per 16th step (-1 = rest), two phrases that alternate
  const HARP = [
    [1, -1, -1, -1, 2, -1, -1, -1, 4, -1, -1, -1, -1, -1, -1, -1],
    [-1, -1, -1, -1, 3, -1, -1, -1, 2, -1, -1, -1, 1, -1, -1, -1]
  ];
  let musicOn = musicVol > 0, bus = null, echo = null, step = 0, nextT = 0;
  const song = new Audio('assets/music.mp3');
  let useFile = null; // null until the browser knows whether the file exists
  song.loop = true; song.volume = MUSIC_VOL * musicVol;
  song.oncanplay = () => { useFile = true; };
  song.onerror = () => { useFile = false; };

  const hz = m => 440 * Math.pow(2, (m - 69) / 12);
  function note(freq, t, dur, type, vol, attack, out) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(out);
    o.start(t); o.stop(t + dur + 0.05);
  }

  function playStep(i, t) {
    const chord = CHORDS[Math.floor(i / 32) % CHORDS.length], s = i % 16;
    // strings: two slightly detuned voices per note with a slow swell
    if (i % 32 === 0) chord.slice(1).forEach(m => {
      note(hz(m) * 0.998, t, STEP * 40, 'triangle', 0.028, 3.0, bus);
      note(hz(m) * 1.002, t, STEP * 40, 'sine', 0.028, 3.0, bus);
    });
    if (i % 32 === 0) note(hz(chord[0] - 12), t, STEP * 32, 'sine', 0.1, 1.5, bus);
    const p = HARP[Math.floor(i / 16) % 2][s];
    if (p >= 0 && i >= 32) {
      const f = hz(chord[p] + 12);
      note(f, t, 2.4, 'sine', 0.05, 0.02, echo);
      note(f * 2, t, 0.9, 'sine', 0.008, 0.02, echo);
    }
  }

  function initMusic() {
    bus = ac.createGain(); bus.gain.value = MUSIC_VOL * musicVol; bus.connect(ac.destination);
    echo = ac.createBiquadFilter(); echo.type = 'lowpass'; echo.frequency.value = 1500;
    const delay = ac.createDelay(1), fb = ac.createGain();
    delay.delayTime.value = STEP * 3; fb.gain.value = 0.42;
    echo.connect(bus); echo.connect(delay); delay.connect(fb); fb.connect(delay); delay.connect(bus);
  }

  setInterval(() => {
    if (!musicOn || useFile !== false || !ac || ac.state !== 'running') return;
    if (!bus) initMusic();
    if (nextT < ac.currentTime) nextT = ac.currentTime + 0.05;
    while (nextT < ac.currentTime + 1.2) { playStep(step++, nextT); nextT += STEP; }
  }, 200);

  function startMusic() {
    if (!musicOn) return;
    if (useFile === false) ensureCtx();
    else if (song.paused) song.play().catch(() => {});
  }
  function setMusicVolume(v) {
    musicVol = v; musicOn = v > 0; save('vol-music', v);
    song.volume = MUSIC_VOL * v;
    if (!musicOn) song.pause();
    if (bus) bus.gain.setTargetAtTime(MUSIC_VOL * v, ac.currentTime, 0.05);
    startMusic();
  }

  window.addEventListener('pointerdown', ensure, { passive: true });
  window.addEventListener('keydown', ensure, { passive: true });
  window.addEventListener('pointerdown', startMusic, { passive: true });
  window.addEventListener('keydown', startMusic, { passive: true });

  function setCamera(cx, cy, vw, vh) { camCX = cx; camCY = cy; viewW = vw; viewH = vh; }
  const applySfx = () => { if (master && ac) master.gain.setValueAtTime(muted ? 0 : 0.42 * sfxVol, ac.currentTime); };
  function setSfxVolume(v) { sfxVol = v; muted = v === 0; save('vol-sfx', v); applySfx(); }
  function toggleMute() {
    muted = !muted;
    if (!muted && sfxVol === 0) sfxVol = 1;
    applySfx();
    return muted;
  }
  const getVolumes = () => ({ sfx: muted ? 0 : sfxVol, music: musicVol });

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

  function noise(dur, filterFreq, q, vol, pan = 0, delay = 0) {
    if (!ensure() || vol <= 0.01) return;
    const len = Math.floor(ac.sampleRate * dur);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource(); src.buffer = buf;
    const flt = ac.createBiquadFilter(); flt.type = 'lowpass'; flt.frequency.value = filterFreq; flt.Q.value = q;
    const g = ac.createGain(), t0 = ac.currentTime + delay;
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

  // a card flicked off the deck: noise through a band that sweeps upward, swelling then cutting off
  function thwip(vol) {
    if (!ensure()) return;
    const t0 = ac.currentTime, dur = 0.11, j = 0.92 + Math.random() * 0.16;
    const buf = ac.createBuffer(1, Math.floor(ac.sampleRate * dur), ac.sampleRate), data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource(); src.buffer = buf;
    const flt = ac.createBiquadFilter(); flt.type = 'bandpass'; flt.Q.value = 1.4;
    flt.frequency.setValueAtTime(900 * j, t0);
    flt.frequency.exponentialRampToValueAtTime(5200 * j, t0 + 0.085);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.01, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.065);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    src.connect(flt); flt.connect(g); g.connect(master);
    src.start(t0);
    noise(0.016, 6500 * j, 1, vol * 0.3, 0, 0.078); // the snap as it leaves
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
    } else if (kind === 'tree') {
      // crack, knock and clatter, then a bright chime
      noise(0.04, 6000, 1, 0.32 * vol, pan);
      tone(180 * jitter, 70, 0.12, 'square', 0.14 * vol, pan);
      noise(0.12, 900, 1.5, 0.30 * vol, pan);
      [0.09, 0.14, 0.21].forEach((d, i) => tone((900 - i * 130) * jitter, 420, 0.03, 'triangle', 0.14 * vol, pan, d));
      tone(659, 659, 0.14, 'sine', 0.13 * vol, pan, 0.16);
      tone(988, 988, 0.24, 'sine', 0.13 * vol, pan, 0.23);
    } else if (kind === 'rock') {
      // crumbling: the rock-hit knock repeated as a tumble that drops in pitch and fades
      noise(0.30, 420, 0.7, 0.30 * vol, pan);
      [0, 0.06, 0.11, 0.19, 0.29, 0.42].forEach((at, n) => {
        const k = 1 - n * 0.11, when = at + Math.random() * 0.02;
        tone(320 * jitter * k, 110 * k, 0.07, 'triangle', 0.30 * k * vol, pan, when);
        noise(0.04, 1200 * k, 1, 0.14 * k * vol, pan, when);
      });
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
      thwip(0.47);
    } else if (kind === 'buy') {
      tone(784, 784, 0.07, 'sine', 0.20, 0);
      tone(1046, 1175, 0.14, 'sine', 0.22, 0, 0.06);
    } else if (kind === 'shopOpen') {
      // a soft wooden "thock". Pitch varies a little each time.
      const j = 0.94 + Math.random() * 0.12;
      noise(0.035, 2200 * j, 2, 0.34, 0);
      tone(340 * j, 150 * j, 0.09, 'triangle', 0.40, 0);
    } else if (kind === 'shopClose') {
      const j = 0.94 + Math.random() * 0.12;
      noise(0.03, 1600 * j, 2, 0.18, 0);
      tone(270 * j, 130 * j, 0.07, 'triangle', 0.22, 0);
    } else if (kind === 'reroll') {
      // quiet rising chime
      [784, 988, 1175, 1568, 1976].forEach((f, i) => {
        tone(f, f, 0.3, 'sine', 0.045, 0, i * 0.045);
      });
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

  return { setCamera, toggleMute, setSfxVolume, setMusicVolume, getVolumes, playAt, playUI };
})();