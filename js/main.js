// main.js — browser bootstrap: wires Game + Renderer + UI + Audio + input,
// runs the requestAnimationFrame loop, and owns localStorage (best score).

import { Game } from './game.js';
import { Renderer } from './render.js';
import { createUI } from './ui.js';
import { GameAudio } from './audio.js';
import { input, initInput, initTouch, clearEdges } from './input.js';

const canvas = document.getElementById('game');
const root = document.getElementById('ui-root');

const audio = new GameAudio();
const game = new Game({ audio, input });
const renderer = new Renderer(canvas, game);

// Touch devices start each run HELD under the MOVE/DASH hint (the world
// waits for the first touch). Decided once at load, applied synchronously in
// game.start() — no event-ordering fragility (playtest R12's callback-based
// hold never fired on the player's device).
game.holdOnStart = !!(
  (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
  'ontouchstart' in window
);

// R36: the Lumen gate is gone — all cards are in the pool from run 1.
// (If a future player says "run 2 feels the same", meta-progression comes
// back then, named by the player — FE R36.)
const ui = createUI(root, game);

initInput();
initTouch(() => game.mode === 'playing'); // right-half dash zone only fires in-run
// Safety net: the first touch of a run releases a HELD start (ui.js dismisses
// the hint line; this guarantees the world can never stay frozen).
window.addEventListener('pointerdown', () => { if (game.held) game.setHeld(false); }, true);

// Some Androids recompute the layout viewport when entering fullscreen
// (device-scale jump) — the whole page then renders physically bigger
// (playtest b14: "much more zoomed in with larger UI", normal again on exit).
// Counter it: remember the last NON-fullscreen short edge and, if a
// fullscreen viewport comes in narrower, re-issue the viewport meta with an
// initial-scale that restores the original layout size. Restored on exit.
const vwMeta = document.querySelector('meta[name="viewport"]');
let refShort = 0, lastVw = '', pinScale = 0;
function applyVw(content) {
  if (vwMeta && lastVw !== content) { lastVw = content; vwMeta.setAttribute('content', content); }
}
function pinViewport() {
  const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
  const s = Math.min(window.innerWidth, window.innerHeight);
  if (!isFs) {
    refShort = s;
    pinScale = 0;
    applyVw('width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no');
  } else if (refShort > 0 && s < refShort - 4) {
    pinScale = s / refShort;
    const k = pinScale.toFixed(3);
    applyVw(`width=device-width, initial-scale=${k}, maximum-scale=${k}, user-scalable=no`);
  }
}

function resize() {
  pinViewport();
  // Phone legibility can't key off max-width: a landscape phone has a WIDE
  // viewport. Key the small-screen class to the SHORT edge instead, and refit
  // the canvas.
  const s = Math.min(window.innerWidth, window.innerHeight);
  document.body.classList.toggle('small', s < 600);
  // PROPORTIONAL UI SCALE (playtest b25: "phone and PC proportionally
  // similar"): one factor, the same 1080px reference as the camera. A
  // 1080px-short window (PC) → 1.0, byte-identical; a 360px phone band →
  // 0.333. CSS consumes --us; text floors in the CSS keep it legible.
  document.documentElement.style.setProperty('--us', Math.min(1, s / 1080).toFixed(4));
  renderer.resize();
  // (b57: the live viewport-diagnostics line on title + pause is gone —
  // it was a playtest probe, and the player read it as part of the game.)
}
window.addEventListener('resize', resize);
// Fullscreen entry + orientation lock don't always fire 'resize' with settled
// dimensions (playtest: fullscreen showed a cropped, zoomed canvas — the old
// backing store stretched by CSS). A ResizeObserver on the root fires when
// the layout box actually settles; that refit is the one we can trust.
if (typeof ResizeObserver !== 'undefined')
  new ResizeObserver(() => resize()).observe(document.documentElement);
document.addEventListener('fullscreenchange', () => setTimeout(resize, 100));
if (screen && screen.orientation && screen.orientation.addEventListener)
  screen.orientation.addEventListener('change', resize);
resize();

// Unlock audio on the first user gesture.
const unlock = () => audio.unlock();
window.addEventListener('pointerdown', unlock);
window.addEventListener('keydown', unlock);

// --- best score (localStorage, guarded for privacy mode) ------------------
// R46 rename: the key moved with the name; a one-time migration carries the
// player's best over from the old GLOWWORM key.
const BEST_KEY = 'deepdimensions.best';
const OLD_BEST_KEY = 'glowworm.best';
const loadBest = () => {
  let v = 0;
  try { v = parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0; } catch (e) {}
  if (!v) {
    try {
      const old = parseInt(localStorage.getItem(OLD_BEST_KEY) || '0', 10) || 0;
      if (old > 0) { v = old; localStorage.setItem(BEST_KEY, String(old)); }
    } catch (e) {}
  }
  return v;
};
const saveBest = (v) => { try { localStorage.setItem(BEST_KEY, String(v)); } catch (e) {} };
game.best = loadBest();

// b59.41 (device: "as my run ended I tapped the screen… which skipped the
// end screen"): the end screen is a moment to READ, not a door. It waits
// out the death (GO_WAIT) and answers to its own button — or ENTER — only
// after the wait. The button reads dim and dead until the wait is up.
const GO_WAIT = 1800;
let overAt = 0;
game.on('gameover', (stats) => {
  const prev = game.best;
  const isNew = stats.score > prev;
  if (isNew) { game.best = stats.score; saveBest(stats.score); }
  ui.showGameOver(stats, game.best, isNew);
  overAt = performance.now();
});
// Portal acts (R39): depth advances through the portal, not the old 90s
// tick — the descent is the beat the music bed steps up on.
game.on('descend', ({ depth, theme }) => { audio.setIntensity(Math.min(1, depth / 8)); audio.setTheme(theme); }); // R55: the bed glides to the new world's key
// (R48: the 'dim' event is gone with the dim state — the setDim bed now
// belongs to the deep choice alone, driven from game.js.)
game.on('boss', () => audio.setBoss(true));
game.on('bossdown', () => audio.setBoss(false));
// A new run starts with a clean bed: the last run's intensity/dim/boss don't carry.
game.on('start', () => { audio.setIntensity(0); audio.setDim(false); audio.setBoss(false); audio.setTheme(game.theme); });

function startGame() {
  if (game.mode === 'title') { game.start(); ui.setMode(); return; }
  // b59.41: game-over answers only after the wait (button or ENTER — the
  // tap-anywhere door is gone; that's how the end screen got skipped).
  if (game.mode === 'gameover' && performance.now() - overAt >= GO_WAIT) { game.start(); ui.setMode(); }
}

// The retry button is the end screen's only door (pointerdown is
// stopped so the title's tap-anywhere and the dash zone can't touch it).
const goRetry = document.getElementById('go-retry');
goRetry.addEventListener('pointerdown', (e) => e.stopPropagation());
goRetry.addEventListener('click', (e) => { e.stopPropagation(); startGame(); });

let last = performance.now();
function frame(now) {
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.1) dt = 0.1;

  if (input.pause) game.togglePause();
  if (input.mute) { audio.toggleMute(); ui.setMuted(audio.muted); }
  if (input.start) startGame();
  clearEdges();

  game.update(dt);
  renderer.draw(dt);
  ui.setMode();
  ui.updateHud();
  ui.updateDash();
  // b59.41: the retry button reads DEAD (dim, no pointer) until the
  // end screen's wait is up, then it answers — and pulses once it's
  // live, so the eye knows the door is open.
  goRetry.classList.toggle('ready', game.mode === 'gameover' && performance.now() - overAt >= GO_WAIT);

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Click anywhere to start from the TITLE screen. The game-over screen is
// NOT tap-to-restart (b59.41 device: a tap in the death's middle skipped
// the end screen) — its doors are the button and ENTER, after the wait.
window.addEventListener('pointerdown', () => { if (game.mode === 'title') startGame(); });

// Pause if the tab is hidden so we don't burn a run while away.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.mode === 'playing') game.togglePause();
});
