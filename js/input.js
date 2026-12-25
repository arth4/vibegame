// input.js — keyboard state. Browser-only; main.js feeds this object into Game.
// The Game never imports this module, so headless tests can drive their own input.

export const input = {
  up: false,
  down: false,
  left: false,
  right: false,
  dash: false,
  pause: false, // edge; main clears after consuming
  mute: false,  // edge
  start: false, // edge (enter / click handled by ui)
};

const map = {
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  Space: 'dash', ShiftLeft: 'dash', ShiftRight: 'dash',
  KeyP: 'pause', Escape: 'pause',
  KeyM: 'mute',
  Enter: 'start',
};

export function initInput() {
  if (typeof window === 'undefined') return;
  window.addEventListener('keydown', (e) => {
    const k = map[e.code];
    if (!k) return;
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    if (k === 'pause' || k === 'mute' || k === 'start') {
      if (e.repeat) return; // ignore auto-repeat for one-shot actions
      input[k] = true;
    } else {
      input[k] = true;
    }
  });
  window.addEventListener('keyup', (e) => {
    const k = map[e.code];
    if (!k) return;
    if (k === 'pause' || k === 'mute' || k === 'start') return; // edges handled once
    input[k] = false;
  });
  window.addEventListener('blur', () => {
    input.up = input.down = input.left = input.right = input.dash = false;
  });
}

// main.js calls this each frame after the Game consumes pause/mute/start.
export function clearEdges() {
  input.pause = false;
  input.mute = false;
  input.start = false;
}

// --- Touch (phones/tablets) -----------------------------------------------
// Left half: virtual stick, touch-origin based, digital 8-way into the same
// booleans as the keyboard. Right side: a real DASH button (not a whole-half
// zone, so a resting thumb never fires it). Activates on the first touch, so
// mouse/keyboard players see nothing.
const STICK_DEAD = 14, STICK_MAX = 56;
let touchOn = false, stickId = null, stickOX = 0, stickOY = 0, dashId = null;
let baseEl, knobEl, dashEl;

function showTouchUI() {
  if (touchOn) return;
  touchOn = true;
  document.body.classList.add('touch');
  baseEl = document.createElement('div'); baseEl.className = 'stick-base';
  knobEl = document.createElement('div'); knobEl.className = 'stick-knob';
  dashEl = document.createElement('div'); dashEl.className = 'dash-btn'; dashEl.textContent = 'DASH';
  document.body.append(baseEl, knobEl, dashEl);
  dashEl.addEventListener('pointerdown', (e) => { e.preventDefault(); dashId = e.pointerId; input.dash = true; dashEl.classList.add('active'); });
  const dashEnd = (e) => { if (e.pointerId === dashId) { dashId = null; input.dash = false; dashEl.classList.remove('active'); } };
  dashEl.addEventListener('pointerup', dashEnd);
  dashEl.addEventListener('pointercancel', dashEnd);
}

function stickVisual(ox, oy, dx, dy) {
  baseEl.style.transform = `translate(${ox - 56}px, ${oy - 56}px)`;
  knobEl.style.transform = `translate(${ox + dx - 28}px, ${oy + dy - 28}px)`;
}

function stickFrom(dx, dy) {
  if (Math.hypot(dx, dy) < STICK_DEAD) { input.up = input.down = input.left = input.right = false; return; }
  const nx = dx / Math.hypot(dx, dy), ny = dy / Math.hypot(dx, dy);
  input.right = nx > 0.3; input.left = nx < -0.3;
  input.down = ny > 0.3; input.up = ny < -0.3;
}

export function initTouch() {
  if (typeof window === 'undefined') return;
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || e.clientX >= window.innerWidth / 2) return;
    showTouchUI();
    if (stickId !== null) return;
    stickId = e.pointerId; stickOX = e.clientX; stickOY = e.clientY;
    baseEl.style.opacity = knobEl.style.opacity = 1;
    stickVisual(stickOX, stickOY, 0, 0);
  });
  window.addEventListener('pointermove', (e) => {
    if (e.pointerId !== stickId) return;
    let dx = e.clientX - stickOX, dy = e.clientY - stickOY;
    const d = Math.hypot(dx, dy);
    if (d > STICK_MAX) { dx *= STICK_MAX / d; dy *= STICK_MAX / d; }
    stickVisual(stickOX, stickOY, dx, dy);
    stickFrom(dx, dy);
  });
  const end = (e) => {
    if (e.pointerId === stickId) {
      stickId = null;
      input.up = input.down = input.left = input.right = false;
      baseEl.style.opacity = knobEl.style.opacity = 0;
    }
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('contextmenu', (e) => e.preventDefault()); // long-press
}
