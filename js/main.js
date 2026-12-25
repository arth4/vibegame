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
const ui = createUI(root, game);

initInput();
initTouch();

function resize() { renderer.resize(); }
window.addEventListener('resize', resize);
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
  ui.showGameOver(stats, game.best, isNew);
});
game.on('depth', (d) => audio.setIntensity(Math.min(1, d / 8)));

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
