// main.js — browser bootstrap: wires Game + Renderer + UI + Audio + input,
// runs the requestAnimationFrame loop, and owns localStorage (best score).

import { Game } from './game.js';
import { Renderer } from './render.js';
import { createUI } from './ui.js';
import { GameAudio } from './audio.js';
import { MUTATIONS } from './mutations.js';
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

// --- Lumens: the across-runs currency (localStorage, guarded) --------------
const LUMEN_KEY = 'glowworm.lumens';
const CARDS_KEY = 'glowworm.cards';
const loadInt = (k) => { try { return Math.max(0, parseInt(localStorage.getItem(k) || '0', 10) || 0); } catch (e) { return 0; } };
const saveInt = (k, v) => { try { localStorage.setItem(k, String(v)); } catch (e) {} };
const loadCards = () => { try { return new Set(JSON.parse(localStorage.getItem(CARDS_KEY) || '[]')); } catch (e) { return new Set(); } };
const saveCards = (s) => { try { localStorage.setItem(CARDS_KEY, JSON.stringify([...s])); } catch (e) {} };

let lumens = loadInt(LUMEN_KEY);
let unlocked = loadCards();
const STARTERS = MUTATIONS.filter((m) => !m.cost).map((m) => m.id);
game.unlocked = new Set([...STARTERS, ...unlocked]);

const meta = {
  get lumens() { return lumens; },
  get unlocked() { return unlocked; },
  unlock(id, cost) {
    if (lumens < cost || unlocked.has(id)) return;
    lumens -= cost; saveInt(LUMEN_KEY, lumens);
    unlocked.add(id); saveCards(unlocked);
    game.unlocked = new Set([...STARTERS, ...unlocked]);
  },
};

const ui = createUI(root, game, meta);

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
  // Live viewport diagnostics (title + pause): viewport size, device scale,
  // camera zoom, and whether the fullscreen pin engaged. For playtest
  // comparison — normal vs fullscreen.
  const info = `${window.innerWidth}×${window.innerHeight} · dpr ${renderer.dpr} · vs ${renderer.vs.toFixed(2)} · scr ${screen.width}×${screen.height}${pinScale ? ' · pin ' + pinScale.toFixed(3) : ''}`;
  document.querySelectorAll('.vinfo').forEach((n) => { n.textContent = info; });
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
const BEST_KEY = 'glowworm.best';
const loadBest = () => { try { return parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0; } catch (e) { return 0; } };
const saveBest = (v) => { try { localStorage.setItem(BEST_KEY, String(v)); } catch (e) {} };
game.best = loadBest();

game.on('gameover', (stats) => {
  const prev = game.best;
  const isNew = stats.score > prev;
  if (isNew) { game.best = stats.score; saveBest(stats.score); }
  const earned = Math.floor(stats.score / 150); // the deep keeps a sliver of your light
  lumens += earned; saveInt(LUMEN_KEY, lumens);
  ui.showGameOver(stats, game.best, isNew, earned);
});
game.on('depth', (d) => audio.setIntensity(Math.min(1, d / 8)));
game.on('dim', (on) => audio.setDim(on));
game.on('boss', () => audio.setBoss(true));
game.on('bossdown', () => audio.setBoss(false));
// A new run starts with a clean bed: the last run's intensity/dim/boss don't carry.
game.on('start', () => { audio.setIntensity(0); audio.setDim(false); audio.setBoss(false); });

function startGame() { if (game.mode === 'title' || game.mode === 'gameover') { game.start(); ui.setMode(); } }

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

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Click anywhere to start from the title / game-over screens.
window.addEventListener('pointerdown', () => startGame());

// Pause if the tab is hidden so we don't burn a run while away.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.mode === 'playing') game.togglePause();
});
