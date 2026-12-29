// debug.js — DEBUG MODE (?debug in the URL). Player request b59.104:
// "track stats like time to each level and how kind each warden fight took
// etc and show after run in a copyable form. Also add some debug mode only
// features to pause me u like set level and set depth and any other useful
// features."
//
// Two parts, so the sim stays headless-clean:
//   createDebugTracker(game) — PURE (no DOM): rides the sim's EXISTING
//     events (start / boss / bossdown / descend / gameover) and polls the
//     player level each tick. No sim file is touched to carry a stat.
//     Node-importable, smoke-pinned (case AA).
//   createDebugPanel(root, game, tracker) — DOM: the control grid INSIDE
//     the PAUSED overlay (b59.107: "put it in the pause menu") — resume,
//     +levels, next/set world, spawn/kill Warden, mark-all-seen, fill
//     glow/hp, die/surface — a bright DEBUG badge on the title screen, and
//     the copyable RUN REPORT on the end screen. Built only when ?debug.
//
// Every timestamp is game.time (RUN seconds — pauses don't count), which
// is what balance analysis wants: "how long did the d7 fight take at
// d7", not "plus the 40s you were paused reading a forum".

import { CFG } from './config.js';
import { fmtTime } from './util.js';
import { placeName } from './flavor.js';
import { MUTATIONS, DEEP_CARDS } from './mutations.js';

// ---------------------------------------------------------------------------
// The tracker (pure)
// ---------------------------------------------------------------------------
export function createDebugTracker(game) {
  const data = {
    started: false,
    levels: [],   // { lv, t } — the run time each level was reached
    wardens: [],  // { n, theme, depth, start, end } — spawn → kill
    worlds: [],   // { theme, depth, start, end } — the span spent in each
    final: null,  // the gameover payload
    cards: null,  // the held build at run's end
  };
  let lastLv = 0;
  const closeWorld = () => {
    const w = data.worlds[data.worlds.length - 1];
    if (w && w.end == null) w.end = game.time;
  };
  game.on('start', () => {
    data.started = true;
    data.levels = []; data.wardens = []; data.worlds = [];
    data.final = null; data.cards = null;
    lastLv = game.player ? game.player.level : 1;
    data.worlds.push({ theme: game.theme, depth: game.depth, start: 0, end: null });
  });
  game.on('boss', () => {
    data.wardens.push({ n: data.wardens.length + 1, theme: game.theme, depth: game.depth, start: game.time, end: null });
  });
  game.on('bossdown', () => {
    const w = data.wardens[data.wardens.length - 1];
    if (w && w.end == null) w.end = game.time;
  });
  game.on('descend', ({ depth, theme }) => {
    closeWorld();
    data.worlds.push({ theme, depth, start: game.time, end: null });
  });
  game.on('gameover', (stats) => {
    closeWorld();
    data.final = stats;
    const held = [];
    for (const c of [...MUTATIONS, ...DEEP_CARDS]) {
      const n = game.mutCount[c.id];
      if (n) held.push(`${c.name}×${n}`);
    }
    data.cards = held;
  });
  // The host calls this each frame: level-ups are a STATE the sim owns
  // (xp → pendingLevels → choose), so the tracker watches the state rather
  // than fishing for a hook — it also catches debug +LV grants.
  function tick() {
    if (!data.started || game.mode === 'title' || !game.player) return;
    const lv = game.player.level;
    while (lastLv < lv) { lastLv++; data.levels.push({ lv: lastLv, t: game.time }); }
  }
  return { data, tick, report: () => buildReport(data) };
}

// The copyable block. Pure over the collected state — smoke-pinned.
export function buildReport(d) {
  const f = fmtTime;
  const L = [];
  L.push('DEEP DIMENSIONS — RUN REPORT');
  if (!d.started || !d.final) { L.push('(run in progress)'); return L.join('\n'); }
  const s = d.final;
  L.push(`run ${f(s.time)} · score ${s.score.toLocaleString()} · kills ${s.kills} · level ${s.level} · depth ${s.depth}`);
  L.push(`result: ${s.surfaced ? 'SURFACED' : 'died' + (s.cause ? ` (${s.cause})` : '')}`);
  L.push(`route: ${(s.path || []).map(placeName).join('  →  ')}`);
  L.push('');
  L.push('LEVELS (run time reached)');
  if (!d.levels.length) L.push('(no level-ups)');
  else for (let i = 0; i < d.levels.length; i += 6)
    L.push(d.levels.slice(i, i + 6).map((l) => `LV${l.lv} ${f(l.t)}`).join('   '));
  L.push('');
  L.push('WARDENS (fight = spawn → kill)');
  if (!d.wardens.length) L.push('(none)');
  else for (const w of d.wardens)
    L.push(`#${w.n}  ${placeName(w.theme)}  d${w.depth}  fight ${f((w.end ?? w.start) - w.start)}  kill @ ${w.end != null ? f(w.end) : '—'}`);
  L.push('');
  L.push('WORLDS (time in)');
  for (const w of d.worlds)
    L.push(`${placeName(w.theme)}  d${w.depth}  ${f(w.start)} → ${w.end != null ? f(w.end) : '…'}  (${f((w.end ?? w.start) - w.start)})`);
  if (d.cards && d.cards.length) {
    L.push('');
    L.push('BUILD (cards held)');
    for (let i = 0; i < d.cards.length; i += 4) L.push(d.cards.slice(i, i + 4).join('  '));
  }
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// The panel (DOM) — built only in debug mode
// ---------------------------------------------------------------------------
export function createDebugPanel(root, game, tracker) {
  // b59.106 (player: "put something in the title screen to show I'm in
  // debug mode too"): the title screen is where the player looks, so the
  // MODE announces itself there — a bright badge under the build tag.
  // It is also the diagnostic: badge present = this build runs debug and
  // the URL flag was read; badge absent = stale build (the tag says which).
  const tBottom = root.querySelector('#title .t-bottom');
  if (tBottom) {
    const badge = document.createElement('div');
    badge.className = 'dbg-badge';
    badge.textContent = 'DEBUG MODE — ON';
    tBottom.appendChild(badge);
  }
  // b59.107 (player: "can you just put it in the pause menu like I asked"):
  // the controls live INSIDE the PAUSED overlay — pause, and they're there.
  // The corner panel is cut (no duplicate).
  const panel = document.createElement('div');
  panel.className = 'dbg-panel';
  const depthOpts = CFG.themes.active
    .map((t, i) => `<option value="${i + 1}">${i + 1} · ${CFG.themes.names[t]}</option>`)
    .join('');
  panel.innerHTML = `
    <div class="dbg-title">DEBUG</div>
    <div class="dbg-grid">
      <button data-op="resume">RESUME</button>
      <button data-op="lv1">+1 LV</button>
      <button data-op="lv5">+5 LV</button>
      <button data-op="next">NEXT WORLD</button>
      <select data-op="depth" title="jump to depth (real descents)"><option value="">DEPTH…</option>${depthOpts}</select>
      <button data-op="spawn">SPAWN WARDEN</button>
      <button data-op="kill">KILL WARDEN</button>
      <button data-op="seen" title="mark every world seen — the next Warden death opens the finale gate">ALL SEEN</button>
      <button data-op="glow">FULL GLOW</button>
      <button data-op="hp">FULL HP</button>
      <button data-op="die">DIE</button>
      <button data-op="surface">SURFACE</button>
    </div>`;
  // Before the fullscreen button (the overlay's last child).
  const fsBtn = root.querySelector('#fs-btn-pause');
  fsBtn ? root.querySelector('#pause').insertBefore(panel, fsBtn) : root.querySelector('#pause').appendChild(panel);

  // The run report — a <details> on the end screen, its COPY button the
  // clipboard (with a select-all fallback for non-secure contexts).
  const go = root.querySelector('#gameover');
  const rep = document.createElement('details');
  rep.className = 'dbg-report';
  rep.innerHTML = `<summary>RUN REPORT (debug)</summary><pre class="dbg-pre"></pre><button class="dbg-copy">COPY REPORT</button>`;
  go.appendChild(rep);
  const pre = rep.querySelector('pre');
  game.on('gameover', () => {
    pre.textContent = tracker.report();
    rep.open = true;
  });
  rep.querySelector('.dbg-copy').addEventListener('click', async (e) => {
    e.stopPropagation();
    const txt = pre.textContent;
    try {
      await navigator.clipboard.writeText(txt);
      flash('COPIED');
    } catch (err) {
      const ta = document.createElement('textarea');
      ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); flash('COPIED'); } catch (e2) { flash('SELECT + COPY'); }
      ta.remove();
    }
  });
  let flashTimer = null;
  function flash(msg) {
    const b = rep.querySelector('.dbg-copy');
    b.textContent = msg;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { b.textContent = 'COPY REPORT'; }, 1200);
  }

  // The ops — every one walks the REAL flow (a real descent, a real
  // heartbeat spawn, a real kill), so the numbers the report prints are
  // the numbers the game actually ran.
  const ops = {
    resume: () => game.togglePause(),
    lv1: () => { game.pendingLevels += 1; },
    lv5: () => { game.pendingLevels += 5; },
    next: () => { if (!game.portals.length) game.descendPortal({ theme: game.pickTheme(game.theme) }); },
    spawn: () => {
      // The heartbeat's own door: on the next update tick the director
      // crosses CFG.depth.every and spawns the Warden through its real
      // path (clearField, arch, HP table, the 'boss' event).
      if (!game.portals.length && !game.bossAlive()) game.depthTimer = CFG.depth.every - 0.01;
    },
    kill: () => {
      const b = game.enemies.find((e) => e.boss && !e.dead);
      if (b) game.damageEnemy(b, 1e9);
    },
    seen: () => {
      // The finale test (b59.103 device gate): every world on the route,
      // so the next Warden's death opens THE SURFACE instead of a fork.
      game.worldPath = CFG.themes.active.slice();
      game.prevTheme = game.worldPath[game.worldPath.length - 1];
    },
    glow: () => { game.glow = game.glowCap(); },
    hp: () => { game.player.hp = game.player.maxHp; },
    die: () => { game.die(); },
    surface: () => { game.surface(); },
  };
  // The PAUSED overlay is "tap ANYWHERE to resume" (ui.js's click handler
  // on #pause) — a debug tap must NOT resume the run: stop both phases.
  panel.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.target.tagName === 'BUTTON') ops[e.target.dataset.op] && ops[e.target.dataset.op]();
  });
  panel.addEventListener('click', (e) => e.stopPropagation());
  panel.querySelector('[data-op="depth"]').addEventListener('change', (e) => {
    const target = Number(e.target.value);
    e.target.value = '';
    if (!target || game.portals.length) return;
    // Real descents until the depth is reached — the route line in the
    // report shows exactly which worlds the jump walked through.
    while (game.depth < target && !game.portals.length) game.descendPortal({ theme: game.pickTheme(game.theme) });
  });

  // No show/hide of its own: the panel rides the PAUSED overlay, which
  // ui.js already shows only in mode 'paused'. The title badge is the
  // other debug-only surface (built above).
}
