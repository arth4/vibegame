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
