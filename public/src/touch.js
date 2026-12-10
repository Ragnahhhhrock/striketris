// Touch controls, twin stick: left thumb moves the body, right thumb turns the head and aims,
// and a long press on the right (hold still, then keep holding) fires. Plus the block steer pad.
// Buttons feed the same key codes the keyboard uses, so main.js has one input path.
const $ = id => document.getElementById(id);
const capture = (el, id) => { try { el.setPointerCapture(id); } catch { /* pointer already gone */ } };

// Some mobile browsers (iOS Chrome/Gemini-style shells, "Request Desktop Site", iPadOS) don't report
// `pointer: coarse`, so also check any-pointer, hover:none, and touch points. ?touch=0 forces it off.
export const isTouch = () => {
  const q = new URLSearchParams(location.search);
  if (q.get('touch') === '0') return false;
  if (q.has('touch')) return true;
  const mm = s => { try { return matchMedia(s).matches; } catch { return false; } };
  if (mm('(pointer: coarse)') || mm('(any-pointer: coarse)') || mm('(hover: none)')) return true;
  return (navigator.maxTouchPoints || 0) > 1 && ('ontouchstart' in window);
};

const STICK_R = 54;      // px of travel for full speed
const DEAD = 0.12;
const HOLD_MS = 280;     // right thumb held this long without moving starts firing
const HOLD_SLOP = 10;    // px the thumb may wander and still count as a long press
const LOOK_SENS = 1.6;   // multiplier on the mouse sensitivity

// main.js sets <body data-ctl="play|follow|free"> and data-pad="steer", data-steerable="1"; CSS shows groups from those.
const BUTTONS = [
  // [id, label, code, group, hold]
  ['tScores', 'Scores', 'Tab', 'all', true],
  ['tSteer', 'Steer', '@steer', 'steerable', false],
  ['tUp', '▲', 'ArrowUp', 'steer', false],
  ['tDown', '▼', 'ArrowDown', 'steer', false],
  ['tLeft', '◀', 'ArrowLeft', 'steer', false],
  ['tRight', '▶', 'ArrowRight', 'steer', false],
  ['tRotL', '↺', 'KeyZ', 'steer', false],
  ['tRotR', '↻', 'KeyX', 'steer', false],
  ['tFlip', 'Flip', 'KeyV', 'steer', false],
  ['tTumble', 'Tumble', 'KeyB', 'steer', false],
  ['tDrop', 'Drop', 'Enter', 'steer', false],
  ['tNext', 'Next', 'KeyE', 'follow', false],
  ['tPrev', 'Prev', 'KeyQ', 'follow', false],
  ['tCam', 'Camera', 'KeyF', 'specall', false],
  ['tPause', 'Pause', 'KeyP', 'specall', false],
  ['tUpFly', 'Up', 'Space', 'free', true],
  ['tDownFly', 'Down', 'KeyC', 'free', true],
  ['tFast', 'Fast', 'ShiftLeft', 'free', true],
];

export class TouchControls {
  // api: { key(code, down), look(dx, dy), pause(), toggleSteer() }
  // Combat on touch is just move, aim and fire. Firing on an empty magazine reloads.
  constructor(api) {
    this.api = api;
    this.move = { f: 0, r: 0 };
    this.enabled = false;
    if (isTouch()) return this.enable();
    // Detection can miss on some phones/browsers: the first real finger touch turns controls on.
    if (new URLSearchParams(location.search).get('touch') === '0') return;
    const onTouch = e => {
      if (e.type === 'pointerdown' && e.pointerType !== 'touch') return;
      removeEventListener('pointerdown', onTouch, true); removeEventListener('touchstart', onTouch, true);
      this.enable();
    };
    addEventListener('pointerdown', onTouch, true);
    addEventListener('touchstart', onTouch, true);
  }

  enable() {
    if (this.enabled) return;
    this.enabled = true;
    document.body.classList.add('touch');
    this.build();
  }

  build() {
    const root = document.createElement('div');
    root.id = 'touch';
    root.innerHTML = `
      <div id="tLook"><div id="tAim"><i></i></div></div>
      <div id="tStickZone"><div id="tStick"><i></i></div></div>
      <button id="tMenu" aria-label="Menu">II</button>
      ${BUTTONS.map(([id, label, , group]) => `<button id="${id}" class="tb" data-g="${group}">${label}</button>`).join('')}`;
    document.body.appendChild(root);

    this.stick = $('tStick'); this.knob = this.stick.firstElementChild;
    this.bindLook($('tLook'), $('tAim'));
    this.bindStick($('tStickZone'));
    $('tMenu').addEventListener('pointerdown', e => { e.preventDefault(); this.api.pause(); });
    for (const [id, , code, , hold] of BUTTONS) this.bindButton($(id), code, hold);
    // Stop pinch zoom, double-tap zoom and rubber-banding while playing.
    for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, e => e.preventDefault());
    document.addEventListener('touchmove', e => { if (document.body.dataset.mode === 'play') e.preventDefault(); }, { passive: false });
  }

  // Right thumb: drag turns the head and aims. Press and hold still for HOLD_MS to open fire, then keep
  // holding (and dragging to aim) to keep firing. Lift to stop.
  bindLook(el, ring) {
    let id = null, last = null, start = null, timer = 0, firing = false;
    const playing = () => document.body.dataset.ctl === 'play' && document.body.dataset.pad !== 'steer';
    const show = (x, y) => {
      const r = el.getBoundingClientRect();
      ring.style.left = `${x - r.left}px`; ring.style.top = `${y - r.top}px`;
    };
    const stopFire = () => {
      clearTimeout(timer); timer = 0;
      if (firing) { firing = false; this.api.key('Mouse0', false); }
      ring.classList.remove('hold', 'fire');
    };
    el.addEventListener('pointerdown', e => {
      if (id !== null) return;
      id = e.pointerId; capture(el, id);
      last = start = [e.clientX, e.clientY];
      show(e.clientX, e.clientY); ring.classList.add('on');
      if (!playing()) return;
      ring.classList.add('hold');
      timer = setTimeout(() => {
        timer = 0; ring.classList.remove('hold');
        if (id === null || !playing()) return;
        firing = true; ring.classList.add('fire'); this.api.key('Mouse0', true);
      }, HOLD_MS);
    });
    el.addEventListener('pointermove', e => {
      if (e.pointerId !== id) return;
      this.api.look((e.clientX - last[0]) * LOOK_SENS, (e.clientY - last[1]) * LOOK_SENS);
      last = [e.clientX, e.clientY];
      show(e.clientX, e.clientY);
      if (timer && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > HOLD_SLOP) { clearTimeout(timer); timer = 0; ring.classList.remove('hold'); }
    });
    const end = e => {
      if (e.pointerId !== id) return;
      id = null; stopFire(); ring.classList.remove('on');
    };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  }

  // Left thumb: floating stick for body movement. It appears where the thumb lands.
  bindStick(zone) {
    let id = null, ox = 0, oy = 0;
    const set = (x, y) => {
      let dx = x - ox, dy = y - oy;
      const len = Math.hypot(dx, dy), k = len > STICK_R ? STICK_R / len : 1;
      dx *= k; dy *= k;
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
      const nx = dx / STICK_R, ny = dy / STICK_R, m = Math.hypot(nx, ny);
      if (m < DEAD) { this.move.f = this.move.r = 0; return; }
      const s = Math.min(1, (m - DEAD) / (1 - DEAD)) / m;
      this.move.r = nx * s; this.move.f = -ny * s;
    };
    zone.addEventListener('pointerdown', e => {
      if (id !== null) return;
      id = e.pointerId; capture(zone, id);
      const r = zone.getBoundingClientRect();
      ox = e.clientX; oy = e.clientY;
      this.stick.style.left = `${ox - r.left}px`; this.stick.style.top = `${oy - r.top}px`;
      zone.classList.add('on'); set(ox, oy);
    });
    zone.addEventListener('pointermove', e => { if (e.pointerId === id) set(e.clientX, e.clientY); });
    const end = e => {
      if (e.pointerId !== id) return;
      id = null; zone.classList.remove('on');
      this.move.f = this.move.r = 0; this.knob.style.transform = '';
    };
    zone.addEventListener('pointerup', end); zone.addEventListener('pointercancel', end);
  }

  bindButton(el, code, hold) {
    const down = new Set();
    const press = e => {
      e.preventDefault(); capture(el, e.pointerId);
      down.add(e.pointerId); el.classList.add('on');
      if (code === '@steer') this.api.toggleSteer();
      else this.api.key(code, true);
    };
    const release = e => {
      if (!down.delete(e.pointerId)) return;
      if (!down.size) el.classList.remove('on');
      if (code[0] !== '@') this.api.key(code, false);
    };
    el.addEventListener('pointerdown', press);
    el.addEventListener('pointerup', release); el.addEventListener('pointercancel', release);
    el.addEventListener('contextmenu', e => e.preventDefault());
    void hold;
  }
}
