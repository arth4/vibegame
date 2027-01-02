// main.js — browser bootstrap: wires Game + Renderer + UI + Audio + input,
// runs the requestAnimationFrame loop, and owns localStorage (best score).

import { Game } from './game.js';
import { Renderer } from './render.js';
import { createUI } from './ui.js';
import { GameAudio } from './audio.js';
import { input, initInput, initTouch, clearEdges } from './input.js';
import { titleForDepth, sanitizeName, insertScore } from './scores.js';
import { createDebugTracker, createDebugPanel } from './debug.js';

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

// b59.104 (player): DEBUG MODE — `?debug` in the URL. The tracker is
// event-pure (smoke-pinned, case AA); the panel is DOM and built only
// when the flag is on. A production URL never constructs either.
const DEBUG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug');
const dbgTracker = DEBUG ? createDebugTracker(game) : null;
const dbgPanel = DEBUG ? createDebugPanel(root, game, dbgTracker) : null;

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

// b59.125 (player: "Completely remove the concept of score"): the
// separate BEST-SCORE value (and its localStorage key + GLOWWORM
// migration) is RETIRED — the best run is simply the top row of the
// ledger (depth first, then time), which lives below. Old keys in a
// returning player's storage are simply never read again.

// b59.47 (player idea): run records — the last name and the top-5 list.
// Same guarded localStorage pattern (privacy mode drops them silently).
// (b59.110: the earned-titles ledger is cut — the ceremony is no longer
// first-time-only, so nothing reads the set anymore.)
const NAME_KEY = 'deepdimensions.name';
const SCORES_KEY = 'deepdimensions.scores';
const loadJSON = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const saveJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
// QA B2 (b59.47): valid-JSON-wrong-shape (a hand-edited "foo", an entry
// missing its numbers) must not brick boot or kill the ceremony — shape
// the loads, not just the parse. b59.125: a row is depth + time (the
// score column is gone).
const asList = (v) => (Array.isArray(v) ? v : []).filter((e) => e && typeof e === 'object' && Number.isFinite(e.depth) && Number.isFinite(e.time));
let lastName = loadJSON(NAME_KEY, '');
let scoreList = asList(loadJSON(SCORES_KEY, []));
ui.updateScores(scoreList);

// b59.113 (player): the AUTO-SAVE — the in-progress descent, one guarded
// localStorage blob (privacy mode drops it silently, like the scores).
// Written at every 'descend' (your last portal), cleared when the run ends
// (death OR surfacing — a finished run retires its save). The blob is
// STAMPED with the build: a future code change discards a shape it no
// longer understands instead of corrupting a run (QA B2's shape rule).
const BUILD = 'b59.126';
const SAVE_KEY = 'deepdimensions.save';
const loadSave = () => {
  const v = loadJSON(SAVE_KEY, null);
  return Game.validateRunSave(v, BUILD) ? v : null;
};
const writeSave = (blob) => { try { localStorage.setItem(SAVE_KEY, JSON.stringify({ ...blob, build: BUILD })); } catch (e) {} };
const clearSave = () => { try { localStorage.removeItem(SAVE_KEY); } catch (e) {} runSave = null; };
let runSave = loadSave();

// b59.41 (device: "as my run ended I tapped the screen… which skipped the
// end screen"): the end screen is a moment to READ, not a door. It waits
// out the death (GO_WAIT) and answers to its own button — or ENTER — only
// after the wait. The button reads dim and dead until the wait is up.
const GO_WAIT = 1800;
let overAt = 0;

// The death flow (b59.47): on death, the run's title is computed (clearing
// depth 10/15/20 = being on 11/16/21) and, if the run EARNED a title, the
// ceremony is OWED (b59.110: every time the condition is met, not just the
// first — the moment belongs to the run, not to the ledger) — the name
// prompt's REMEMBER button pulses, the retry stays dead, and the ceremony
// plays after the name is committed. Runs with no title keep the one-tap
// retry exactly (the name commits on exit, prefilled — one tap is still
// one tap). QA B1 (b59.47): this is
// the ONLY gameover handler — an older one ran second and wiped the name
// prefill + the ceremony's affordances on every death.
let pendingRun = null; // { stats, runTitle, owed }
let runCommitted = false;
let ceremonyDone = true;
game.on('gameover', (stats) => {
  if (game.stressMode) return; // b60: the stress bench is not a run — no ledger, no name screen, no save retirement
  // b59.125: "new best" = this run would sit ON TOP of the ledger
  // (depth first, then time-to-reach). Probed on a scratch copy — the
  // real row commits with the name (insertScore is pure).
  const probe = { name: '', title: null, depth: stats.depth, time: stats.depthTime, ts: 0 };
  const isNew = insertScore(scoreList.slice(), probe)[0] === probe;
  // b59.103 FE (the summit must be paid): the Surface gate IS depth 20's
  // portal — a surfaced run CLEARS it, so it earns Depths Reaper (the
  // campaign's last beat is the title ceremony: name the run, then the
  // game's highest honor).
  const runTitle = titleForDepth(stats.surfaced ? stats.depth + 1 : stats.depth);
  // b59.110 (player: "show the ceremony every time the condition is met,
  // not just the first time"): the ceremony is owed by the run itself —
  // every run that clears a threshold plays its title moment.
  const owed = runTitle;
  pendingRun = { stats, runTitle, owed };
  runCommitted = false;
  ceremonyDone = true;
  clearSave(); // b59.113: a run that ENDS (died or surfaced) retires its save
  ui.showGameOver(stats, isNew, scoreList[0] || null, { lastName, owed: !!owed });
  overAt = performance.now();
});
// Portal acts (R39): depth advances through the portal, not the old 90s
// tick — the descent is the beat the music bed steps up on.
game.on('descend', ({ depth, theme }) => {
  if (game.stressMode) return; // b60: the bench never descends (no Warden → no portals) — and it must never write the auto-save
  audio.setIntensity(Math.min(1, depth / 8)); audio.setTheme(theme); // R55: the bed glides to the new world's key
  runSave = game.serializeRun(); writeSave(runSave); // b59.113: the auto-save — your last portal, at every descent
});
// b60: the stress bench's bed — start's 'start' event fired on the
// pre-bench theme (neon), so the host re-keys it once the bench is armed.
game.on('stress', () => { audio.setIntensity(1); audio.setTheme(game.theme); });
// (R48: the 'dim' event is gone with the dim state — the setDim bed now
// belongs to the deep choice alone, driven from game.js.)
game.on('boss', () => audio.setBoss(true));
game.on('bossdown', () => audio.setBoss(false));
// A new run starts with a clean bed: the last run's intensity/dim/boss don't carry.
game.on('start', () => { audio.setIntensity(0); audio.setDim(false); audio.setBoss(false); audio.setTheme(game.theme); });

// b59.47: commit the run record — name (prefilled, letters only, max 12;
// an empty field falls back to 'Nameless'), depth + the time to first
// reach it (b59.125: the score is gone), the title the run earned (if
// any) — into the top-5 list. Once per run. When a ceremony is owed,
// this is also what plays it.
const goName = document.getElementById('go-name');
// b59.117 (device: "the name text box can only have letters written in,
// not space or other chars, auto delete them"): the letters-only rule
// (sanitizeName) now applies WHILE you type, not just at commit — spaces
// and every other character are stripped live (input covers paste too).
goName.addEventListener('input', () => { const c = sanitizeName(goName.value); if (c !== goName.value) goName.value = c; });
const goConfirm = document.getElementById('go-confirm');
function commitRun() {
  if (!pendingRun || runCommitted) return;
  runCommitted = true;
  const name = sanitizeName(goName.value) || 'Nameless';
  lastName = name; saveJSON(NAME_KEY, name);
  const entry = {
    name,
    title: pendingRun.runTitle ? pendingRun.runTitle.name : null,
    depth: pendingRun.stats.depth,
    time: pendingRun.stats.depthTime, // b59.125: the ledger's time = time to first reach the depth
    ts: Date.now(),
  };
  scoreList = insertScore(scoreList, entry); saveJSON(SCORES_KEY, scoreList);
  ui.updateScores(scoreList);
  if (pendingRun.owed) {
    ceremonyDone = false;
    ui.startCeremony({ n: pendingRun.owed.clear, title: pendingRun.owed.name, name }, {
      onStart: () => audio.play('deep'),
      onReveal: () => audio.play('levelup'),
      // b59.57: with CONTINUE gone, the ceremony's end IS the door — the
      // moment finishes, the ledger opens, no second button to hunt for.
      onDone: () => { ceremonyDone = true; advanceToLedger(); },
    });
  }
}
// b59.57 (device: "remove ... the continue button" + "I can click the
// buttons because it just activates the touch joystick"): REMEMBER is the
// end screen's ONE door — commit the run's name, then the ledger (the
// ceremony first, if a title is owed). Dead until the death's wait (GO_WAIT)
// is out, so a panicked tap can't skip the moment (b59.41's ruling holds).
function advanceToLedger() {
  if (game.mode !== 'gameover') return;
  game.toTitle(); ui.openScores(); ui.setMode();
}
function doorTap() {
  if (game.mode !== 'gameover') return;
  if (performance.now() - overAt < GO_WAIT) return;
  if (pendingRun && pendingRun.owed && !ceremonyDone) return; // the ceremony is playing; its end advances
  if (!runCommitted) commitRun();
  if (!pendingRun || !pendingRun.owed) advanceToLedger(); // owed: commitRun armed the ceremony; onDone advances
}
goConfirm.addEventListener('pointerdown', (e) => e.stopPropagation());
goConfirm.addEventListener('click', (e) => { e.stopPropagation(); doorTap(); });
// b59.67 (player): ENTER is dead on the death screen — in the name field
// and everywhere. REMEMBER is the only door; the field is for the name.

function startGame() {
  // b59.67 (player: "remove that text and functionality"): ENTER no longer
  // opens anything on the death screen — REMEMBER is its only door (the
  // name stays prefilled from the last run, but the tap is still the tap).
  // ENTER is the title screen's door only.
  if (game.mode !== 'title') return;
  // b59.47: the ledger page is open — its BACK is the only door.
  if (ui.isScoresOpen()) return;
  // b59.113 (player): an in-progress descent asks the question the player
  // owns — continue it, or delete it and start new (a third, quiet door:
  // back, keeping the save).
  if (runSave) { ui.openContinueChoice(runSave.depth); ui.setMode(); return; }
  beginRun(null);
}
function beginRun(save) {
  ui.closeContinueChoice();
  game.start();
  if (save) {
    game.restoreRun(save); // the build replays, the route and scalars restore
    audio.setTheme(game.theme);
    audio.setIntensity(Math.min(1, game.depth / 8));
    runSave = save; // the resumed run's save stands until its next descent
  }
  ui.setMode();
}

// b59.47 (player flow): the menu doors. The ledger page is a UI layer
// over the title screen (the sim is idle at 'title' behind it), so its
// buttons only ever toggle the page — never start a run.
const btnPlay = document.getElementById('btn-play');
const btnScores = document.getElementById('btn-scores');
const btnBack = document.getElementById('btn-back');
for (const b of [btnPlay, btnScores, btnBack]) b.addEventListener('pointerdown', (e) => e.stopPropagation());
btnPlay.addEventListener('click', (e) => { e.stopPropagation(); startGame(); });
btnScores.addEventListener('click', (e) => { e.stopPropagation(); if (game.mode === 'title') ui.openScores(); });
btnBack.addEventListener('click', (e) => { e.stopPropagation(); ui.closeScores(); });
// b59.113: the in-progress descent's three doors (over the title, like the
// ledger page — the sim is idle at 'title' behind it).
const ccContinue = document.getElementById('cc-continue');
const ccNew = document.getElementById('cc-new');
const ccBack = document.getElementById('cc-back');
for (const b of [ccContinue, ccNew, ccBack]) b.addEventListener('pointerdown', (e) => e.stopPropagation());
ccContinue.addEventListener('click', (e) => { e.stopPropagation(); const s = runSave; runSave = null; beginRun(s); });
ccNew.addEventListener('click', (e) => { e.stopPropagation(); clearSave(); beginRun(null); });
ccBack.addEventListener('click', (e) => { e.stopPropagation(); ui.closeContinueChoice(); ui.setMode(); });
// b59.113: the pause menu's door OUT — QUIT asks, then leaves. The run ends
// unrecorded; the last portal's save stands.
const btnQuit = document.getElementById('btn-quit');
const qcQuit = document.getElementById('qc-quit');
const qcStay = document.getElementById('qc-stay');
for (const b of [btnQuit, qcQuit, qcStay]) b.addEventListener('pointerdown', (e) => e.stopPropagation());
btnQuit.addEventListener('click', (e) => { e.stopPropagation(); ui.armQuit(); });
qcStay.addEventListener('click', (e) => { e.stopPropagation(); ui.disarmQuit(); });
qcQuit.addEventListener('click', (e) => {
  e.stopPropagation();
  ui.disarmQuit();
  game.quitRun();
  audio.setDim(false); audio.setBoss(false); audio.setIntensity(0); // the last run's bed does not haunt the menu
  ui.setMode();
});
// Esc is BACK on PC (the page has no other keys).
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ui.isScoresOpen()) ui.closeScores(); });

// (b59.57: the CONTINUE button is gone — REMEMBER's listeners are above,
// where doorTap lives.)

let last = performance.now();
function frame(now) {
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.1) dt = 0.1;

  if (input.pause) game.togglePause();
  if (input.mute) { audio.toggleMute(); ui.setMuted(audio.muted); }
  // b59.113: ENTER confirms the continue choice (keyboard parity with the tap).
  if (input.start) { if (ui.isContinueOpen()) { const s = runSave; runSave = null; beginRun(s); } else startGame(); }
  clearEdges();

  game.update(dt);
  renderer.draw(dt);
  ui.setMode();
  ui.updateHud();
  ui.updateDash();
  ui.tick(now); // b59.47: the ceremony's beats (no-op when it isn't playing)
  // b59.104: the debug tracker polls the level state. (b59.107: the panel
  // rides the PAUSED overlay — ui.js shows it, no mirror needed here.)
  if (dbgTracker) dbgTracker.tick();
  // b59.41: the end screen's door reads DEAD (dim, no pointer) until the
  // wait is up, then it answers — and pulses, so the eye knows the door is
  // open. b59.57: the door is REMEMBER (CONTINUE is gone); b59.47's
  // ceremony hold still applies (claim the name first, then the moment).
  const doorOpen = !pendingRun || !pendingRun.owed || ceremonyDone;
  goConfirm.classList.toggle('ready', game.mode === 'gameover' && performance.now() - overAt >= GO_WAIT && doorOpen);

  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// b59.48 (device: "tap still starts even when not on button"): the title
// screen is a MENU — the buttons are its ONLY doors. The old tap-anywhere
// start fired on empty-space taps (a run the player never asked for);
// it's gone. PLAY (or ENTER on a keyboard) descends.

// Pause if the tab is hidden so we don't burn a run while away.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.mode === 'playing') game.togglePause();
});
