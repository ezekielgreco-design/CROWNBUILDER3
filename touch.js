// touch.js — turns touch gestures into the mouse input game.js already understands
(() => {
  const cvs = document.querySelector('canvas'), hand = document.getElementById('hand-row');
  const SLOP = 10, HOLD_MS = 450;
  let g = null; // the gesture in progress

  const mouse = (type, x, y, button = 0, el = document.elementFromPoint(x, y)) =>
    (el || document.body).dispatchEvent(new MouseEvent(type, { bubbles:true, cancelable:true, clientX:x, clientY:y, button }));
  const click = (x, y, button, el) => { mouse('mousemove', x, y, 0, el); mouse('mousedown', x, y, button, el); mouse('mouseup', x, y, button, el); };
  const spread = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

  function start(e) {
    // while an Earthshaper gem is held, another finger only rotates it
    if (document.querySelector('.earth-ghost')) { e.preventDefault(); return; }
    // second finger while holding a card rotates a building
    if (g?.mode === 'card') {
      e.preventDefault();
      for (const type of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(type, { code:'Space' }));
      return;
    }
    const card = e.target.closest?.('#hand-row .card'), onMap = e.target === cvs;
    if (!card && !onMap) return; // buttons, shop and gems keep their normal behaviour
    e.preventDefault();
    if (onMap && e.touches.length === 2) {
      finish();
      g = { mode:'pinch', d:spread(e.touches), el:e.target };
    } else if (e.touches.length === 1) {
      const t = e.touches[0];
      g = { mode:'wait', card, el:e.target, x:t.clientX, y:t.clientY, lx:t.clientX, ly:t.clientY };
      if (onMap) g.timer = setTimeout(() => { g.mode = 'hold'; navigator.vibrate?.(15); }, HOLD_MS);
    } else return;
    // listen on the touched element: the hand re-renders, and a removed card stops bubbling
    for (const [type, fn] of [['touchmove', move], ['touchend', end], ['touchcancel', end]]) e.target.addEventListener(type, fn, { passive:false });
  }

  function move(e) {
    if (!g) return;
    e.preventDefault();
    if (g.mode === 'pinch') {
      if (e.touches.length < 2) return;
      const d = spread(e.touches), ratio = d / g.d;
      if (ratio > 1.12 || ratio < 0.89) {
        const [a, b] = e.touches;
        cvs.dispatchEvent(new WheelEvent('wheel', { cancelable:true, clientX:(a.clientX + b.clientX) / 2, clientY:(a.clientY + b.clientY) / 2, deltaY: ratio > 1 ? -1 : 1 }));
        g.d = d;
      }
      return;
    }
    const x = e.touches[0].clientX, y = e.touches[0].clientY, dx = x - g.x, dy = y - g.y;
    if (g.mode === 'wait' || g.mode === 'hold') {
      if (Math.hypot(dx, dy) < SLOP) return;
      clearTimeout(g.timer);
      if (g.card) {
        g.mode = Math.abs(dx) > Math.abs(dy) ? 'scroll' : 'card';
        if (g.mode === 'card') mouse('mousedown', g.x, g.y, 0, g.card);
      } else {
        g.button = g.mode === 'hold' ? 0 : 2; // hold then drag selects, plain drag pans
        g.mode = 'drag';
        mouse('mousedown', g.x, g.y, g.button, cvs);
      }
    }
    if (g.mode === 'scroll') hand.scrollLeft -= x - g.lx;
    if (g.mode === 'card' || g.mode === 'drag') mouse('mousemove', x, y);
    g.lx = x; g.ly = y;
  }

  // closes off whatever the current gesture started
  function finish() {
    if (!g) return;
    clearTimeout(g.timer);
    if (g.mode === 'card') mouse('mouseup', g.lx, g.ly);
    else if (g.mode === 'drag') mouse('mouseup', g.lx, g.ly, g.button);
    g = null;
  }

  function end(e) {
    if (!g || (g.mode === 'card' && e.touches.length && !e.target.isSameNode(g.el))) return;
    e.preventDefault();
    if (e.type === 'touchend') {
      if (g.mode === 'wait' && !g.card) click(g.x, g.y, 0, cvs); // tap: select or order
      if (g.mode === 'hold') click(g.x, g.y, 2, cvs);            // hold: deselect or open a building
    }
    finish();
  }

  document.addEventListener('touchstart', start, { passive:false });
})();
