// input.js — keyboard state. Browser-only; main.js feeds this object into Game.
// The Game never imports this module, so headless tests can drive their own input.

export const input = {
  up: false,
  down: false,
  left: false,
  right: false,
  ax: 0, // analog stick (touch) — -1..1; the Game prefers these when non-zero
  ay: 0,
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
    input.ax = input.ay = 0;
  });
}

// main.js calls this each frame after the Game consumes pause/mute/start.
export function clearEdges() {
  input.pause = false;
  input.mute = false;
  input.start = false;
}

// --- Touch (phones/tablets) -----------------------------------------------
// Left half: virtual stick, touch-origin based, analog. Right half: the dash
// ZONE — playtest: a button was too small to press, so the whole half is the
// target (a resting thumb can't fire it: the zone only triggers on a fresh
// touch-down). The zone has no chrome (playtest: a button shape "doesn't
// match the region", a half-screen border was "messy") — a faint arc appears
// bottom-right only while the cooldown runs (ui.js).
// Activates on the first touch, so mouse/keyboard players see nothing.
const STICK_DEAD = 14, STICK_MAX = 56;
let touchOn = false, stickId = null, stickOX = 0, stickOY = 0, dashTO = null;
let baseEl, knobEl, dashEl, dashEnabled = () => false;

function showTouchUI() {
  if (touchOn) return;
  touchOn = true;
  document.body.classList.add('touch');
  baseEl = document.createElement('div'); baseEl.className = 'stick-base';
  knobEl = document.createElement('div'); knobEl.className = 'stick-knob';
  // No text, no label: the zone has no chrome — only the cooldown arc (ui.js).
  // The pad is built once by the ui template (b59.34 — it is the dash
  // indicator on every device, arc painted by ui.js updateDash). Reuse it;
  // create only as a fallback if the template is ever absent.
  dashEl = document.querySelector('.dash-btn');
  if (!dashEl) {
    dashEl = document.createElement('div'); dashEl.className = 'dash-btn';
    document.body.append(dashEl);
  }
  document.body.append(baseEl, knobEl);
}

// One press = one dash (the Game no-ops during cooldown anyway).
function dashTap() {
  input.dash = true;
  if (dashEl) dashEl.classList.add('active');
  clearTimeout(dashTO);
  dashTO = setTimeout(() => {
    input.dash = false;
    if (dashEl) dashEl.classList.remove('active');
  }, 180);
}

function stickVisual(ox, oy, dx, dy) {
  baseEl.style.transform = `translate(${ox - 56}px, ${oy - 56}px)`;
  knobEl.style.transform = `translate(${ox + dx - 28}px, ${oy + dy - 28}px)`;
}

function stickFrom(dx, dy) {
  const d = Math.hypot(dx, dy);
  if (d < STICK_DEAD) { input.ax = input.ay = 0; input.up = input.down = input.left = input.right = false; return; }
  // Analog output: full travel past the dead zone = full speed, unit-clamped.
  const cl = Math.min(1, (d - STICK_DEAD) / (STICK_MAX - STICK_DEAD));
  input.ax = (dx / d) * cl; input.ay = (dy / d) * cl;
  const nx = dx / d, ny = dy / d;
  input.right = nx > 0.3; input.left = nx < -0.3;
  input.down = ny > 0.3; input.up = ny < -0.3;
}

export function initTouch(isPlaying) {
  if (typeof window === 'undefined') return;
  if (isPlaying) dashEnabled = isPlaying;
  // Left half: touch-origin virtual stick. Right half: the dash ZONE — huge
  // and see-through (the faint pad marker is only an affordance, not the
  // target). The zone is only live while playing, so evolve-card taps on the
  // right side never dash.
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    showTouchUI();
    // b59.57 (device: "I can click the buttons because it just activates the
    // touch joystick"): the stick is a PLAY control — the dash zone was
    // already gated to isPlaying(), the left-half stick was not, so any
    // left-half touch over an overlay (game-over, title, pause, evolve)
    // spawned the joystick and the screen's buttons read as dead. Same gate.
    if (!isPlaying()) return;
    if (e.clientX < window.innerWidth / 2) {
      if (stickId !== null) return;
      stickId = e.pointerId; stickOX = e.clientX; stickOY = e.clientY;
      baseEl.style.opacity = knobEl.style.opacity = 1;
      stickVisual(stickOX, stickOY, 0, 0);
    } else if (dashEnabled()) {
      dashTap();
    }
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
      input.ax = input.ay = 0;
      input.up = input.down = input.left = input.right = false;
      baseEl.style.opacity = knobEl.style.opacity = 0;
    }
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('contextmenu', (e) => e.preventDefault()); // long-press
}
