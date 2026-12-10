// Touch controls: four-direction move pad, drag-to-look, one Fire button, block steer pad.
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

const DEAD = 14;         // px from the pad centre before a direction kicks in
const LOOK_SENS = 1.25;  // multiplier on the mouse sensitivity

// main.js sets <body data-ctl="play|follow|free"> and data-pad="steer", data-steerable="1"; CSS shows groups from those.
const BUTTONS = [
  // [id, label, code, group, hold]
  ['tFire', 'Fire', 'Mouse0', 'play', true],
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
  // Combat on touch is just move (four directions) and Fire. Fire on an empty magazine reloads.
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
      <div id="tLook"></div>
      <div id="tPad"><i data-d="up">▲</i><i data-d="left">◀</i><i data-d="right">▶</i><i data-d="down">▼</i></div>
      <button id="tMenu" aria-label="Menu">II</button>
      ${BUTTONS.map(([id, label, , group]) => `<button id="${id}" class="tb" data-g="${group}">${label}</button>`).join('')}`;
    document.body.appendChild(root);

    this.bindLook($('tLook'));
    this.bindPad($('tPad'));
    $('tMenu').addEventListener('pointerdown', e => { e.preventDefault(); this.api.pause(); });
    for (const [id, , code, , hold] of BUTTONS) this.bindButton($(id), code, hold);
    // Fire doubles as a look surface so you can aim while shooting with one thumb.
    this.bindFireLook($('tFire'));
    // Stop pinch zoom, double-tap zoom and rubber-banding while playing.
    for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, e => e.preventDefault());
    document.addEventListener('touchmove', e => { if (document.body.dataset.mode === 'play') e.preventDefault(); }, { passive: false });
  }

  bindLook(el) {
    const last = new Map();
    el.addEventListener('pointerdown', e => { capture(el, e.pointerId); last.set(e.pointerId, [e.clientX, e.clientY]); });
    el.addEventListener('pointermove', e => {
      const p = last.get(e.pointerId); if (!p) return;
      this.api.look((e.clientX - p[0]) * LOOK_SENS, (e.clientY - p[1]) * LOOK_SENS);
      last.set(e.pointerId, [e.clientX, e.clientY]);
    });
    const end = e => last.delete(e.pointerId);
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  }

  bindFireLook(el) {
    const last = new Map();
    el.addEventListener('pointerdown', e => last.set(e.pointerId, [e.clientX, e.clientY]));
    el.addEventListener('pointermove', e => {
      const p = last.get(e.pointerId); if (!p) return;
      this.api.look((e.clientX - p[0]) * LOOK_SENS, (e.clientY - p[1]) * LOOK_SENS);
      last.set(e.pointerId, [e.clientX, e.clientY]);
    });
    const end = e => last.delete(e.pointerId);
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  }

  // Four-way pad: the finger's offset from the pad centre picks one direction (the stronger axis).
  // Slide the thumb to change direction without lifting it.
  bindPad(pad) {
    let id = null;
    const set = (x, y) => {
      const r = pad.getBoundingClientRect();
      const dx = x - (r.left + r.width / 2), dy = y - (r.top + r.height / 2);
      let dir = '';
      if (Math.max(Math.abs(dx), Math.abs(dy)) >= DEAD) dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
      this.move.f = dir === 'up' ? 1 : dir === 'down' ? -1 : 0;
      this.move.r = dir === 'right' ? 1 : dir === 'left' ? -1 : 0;
      pad.dataset.dir = dir;
    };
    const end = e => {
      if (e.pointerId !== id) return;
      id = null; this.move.f = this.move.r = 0; pad.dataset.dir = '';
    };
    pad.addEventListener('pointerdown', e => {
      if (id !== null) return;
      e.preventDefault(); id = e.pointerId; capture(pad, id); set(e.clientX, e.clientY);
    });
    pad.addEventListener('pointermove', e => { if (e.pointerId === id) set(e.clientX, e.clientY); });
    pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);
    pad.addEventListener('contextmenu', e => e.preventDefault());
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
