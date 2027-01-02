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
//     +levels, DEPTH (the difficulty number) and WORLD (a lateral real
//     descent) as two UNCOUPLED axes (b59.109), spawn/kill Warden,
//     mark-all-seen, fill glow/hp, die/surface — a bright DEBUG badge on
//     the title screen, and the copyable RUN REPORT on the end screen.
//     Built only when ?debug.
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
  if (!d.started) { L.push('(no run yet)'); return L.join('\n'); }
  // b59.177 (player): the tables ARE the log — they exist mid-run too (the
  // pause menu's COPY LOG grabs them to the clipboard without showing them).
  // Only the run summary needs the gameover payload; the LEVELS / WARDENS /
  // WORLDS blocks print whatever the tracker has collected so far.
  const s = d.final;
  if (s) {
    L.push(`run ${f(s.time)} · kills ${s.kills} · level ${s.level} · depth ${s.depth} (reached in ${f(s.depthTime)})`); // b59.125: the score is gone
    L.push(`result: ${s.surfaced ? 'SURFACED' : 'died' + (s.cause ? ` (${s.cause})` : '')}`);
    L.push(`route: ${(s.path || []).map(placeName).join('  →  ')}`);
  } else {
    L.push('(run in progress)');
  }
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
  // b60 (player): STRESS TEST — a third door on the main menu (debug only).
  // Starts the benchmark run: depth 20, every mutation at max + Simulacrum,
  // no Warden, invincible, no save data touched (main.js gates the
  // auto-save/ledger/gameover while game.stressMode stands). The door out
  // is pause → QUIT RUN.
  const tMid = root.querySelector('#title .t-mid');
  if (tMid) {
    const stress = document.createElement('button');
    stress.id = 'btn-stress';
    stress.className = 'menu-btn';
    stress.textContent = 'STRESS TEST';
    stress.title = 'Depth-20 load bench: full build, no Warden, invincible — save data untouched';
    stress.addEventListener('pointerdown', (e) => e.stopPropagation());
    stress.addEventListener('click', (e) => {
      e.stopPropagation();
      if (game.mode !== 'title') return;
      const hs = root.querySelector('#highscores');
      if (hs && !hs.classList.contains('hidden')) return; // the ledger page is open — BACK first
      game.startStress();
    });
    tMid.appendChild(stress);
  }
  // b59.107 (player: "can you just put it in the pause menu like I asked"):
  // the controls live INSIDE the PAUSED overlay — pause, and they're there.
  // The corner panel is cut (no duplicate).
  const panel = document.createElement('div');
  panel.className = 'dbg-panel';
  // b59.109 (player): depth and world are UNCOUPLED — the old DEPTH jump
  // walked N random descents to reach the number, yoking "how deep" to
  // "which random worlds I passed through". In gameplay they're separate
  // axes (depth = the difficulty counter, world = the gate's choice), so
  // the controls are now orthogonal: DEPTH sets the number (world
  // untouched), WORLD walks a real descent to the chosen world (depth
  // restored — it lands where you aimed, in either order).
  const depthNumOpts = CFG.themes.active
    .map((_, i) => `<option value="${i + 1}">${i + 1}</option>`)
    .join('');
  const worldOpts = CFG.themes.active
    .map((t, i) => `<option value="${t}">${i + 1} · ${CFG.themes.names[t]}</option>`)
    .join('');
  panel.innerHTML = `
    <div class="dbg-title">DEBUG</div>
    <div class="dbg-grid">
      <button data-op="resume">RESUME</button>
      <button data-op="lv1">+1 LV</button>
      <button data-op="lv5">+5 LV</button>
      <select data-op="depth" title="set the depth number (the difficulty dial — the world is untouched)"><option value="">DEPTH…</option>${depthNumOpts}</select>
      <select data-op="world" title="walk to this world (a real descent — depth stays where it was)"><option value="">WORLD…</option>${worldOpts}</select>
      <button data-op="spawn">SPAWN WARDEN</button>
      <button data-op="kill">KILL WARDEN</button>
      <button data-op="seen" title="mark every world seen — the next Warden death opens the finale gate">ALL SEEN</button>
      <button data-op="glow">FULL GLOW</button>
      <button data-op="hp">FULL HP</button>
      <button data-op="die">DIE</button>
      <button data-op="surface">SURFACE</button>
      <button data-op="copylog" title="copy the current run report to the clipboard (not shown)">COPY LOG</button>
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

  // b59.157 (player: "in debug mode, give the option to revive from a death
  // that just happened"): a REVIVE button on the gameover screen (debug
  // only). Full HP + 3s of invuln + resume — a playtester can see what was
  // next (the fight, the world) without replaying the run. Shown only on a
  // real death; a SURFACED run has nothing to revive from. The world state
  // (enemies, the Warden's HP) is preserved, so the kill is still there to
  // study.
  const reviveBtn = document.createElement('button');
  reviveBtn.className = 'dbg-revive hidden';
  reviveBtn.textContent = 'REVIVE (debug)';
  go.appendChild(reviveBtn);
  reviveBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
  reviveBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const p = game.player;
    p.hp = p.maxHp;
    p.invuln = 3;
    p.absentT = 0;
    game.mode = 'playing'; // the overlay hides on the next frame (ui.js show)
  });
  game.on('gameover', (stats) => {
    reviveBtn.classList.toggle('hidden', !!stats.surfaced);
  });

  // The ops — every one walks the REAL flow (a real descent, a real
  // heartbeat spawn, a real kill), so the numbers the report prints are
  // the numbers the game actually ran.
  const ops = {
    resume: () => game.togglePause(),
    // b59.172 (device: the debug level-up let you PICK a card but the level
    // never incremented): a grant is a REAL level step — level++, the xpNext
    // curve, the queued pick — not a bare pendingLevels bump.
    lv1: () => game.grantLevel(),
    lv5: () => { for (let i = 0; i < 5; i++) game.grantLevel(); },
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
    die: () => { game.die('debug'); }, // b59.141: report the force-quit as 'debug', not the stale last-cause
    surface: () => { game.surface(); },
    // b59.177 (player): copy the CURRENT log to the clipboard WITHOUT
    // showing it — the mid-run snapshot (levels so far, the Warden fights,
    // the world spans) from the pause menu. The end screen keeps its
    // visible REPORT; this is the grab-and-go version. Same clipboard
    // pattern (writeText, select-all fallback) as the end-screen button.
    copylog: async () => {
      const b = panel.querySelector('[data-op="copylog"]');
      const txt = tracker.report();
      try {
        await navigator.clipboard.writeText(txt);
        logFlash(b, 'COPIED');
      } catch (err) {
        const ta = document.createElement('textarea');
        ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); logFlash(b, 'COPIED'); } catch (e2) { logFlash(b, 'SELECT + COPY'); }
        ta.remove();
      }
    },
  };
  let logFlashTimer = null;
  function logFlash(b, msg) {
    b.textContent = msg;
    clearTimeout(logFlashTimer);
    logFlashTimer = setTimeout(() => { b.textContent = 'COPY LOG'; }, 1200);
  }
  // The PAUSED overlay is "tap ANYWHERE to resume" (ui.js's click handler
  // on #pause) — a debug tap must NOT resume the run: stop both phases.
  panel.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.target.tagName === 'BUTTON') ops[e.target.dataset.op] && ops[e.target.dataset.op]();
  });
  panel.addEventListener('click', (e) => e.stopPropagation());
  // DEPTH: the difficulty dial. The number directly — no descents, no
  // world change. The Warden (and the swarm) read game.depth, so a
  // depth-16 dial + SPAWN WARDEN is a depth-16 Warden wherever you are.
  panel.querySelector('[data-op="depth"]').addEventListener('change', (e) => {
    const target = Number(e.target.value);
    e.target.value = '';
    if (!target) return;
    game.depth = target;
    game.recomputeScale();
  });
  // WORLD: walk a REAL descent to the chosen world (worldPath, the
  // director re-key, the music, the floor — all the real handoff), then
  // put the depth back: a lateral move. The world is yours, the depth
  // stays where it was — the two axes never drag each other.
  panel.querySelector('[data-op="world"]').addEventListener('change', (e) => {
    const theme = e.target.value;
    e.target.value = '';
    if (!theme || game.portals.length) return; // the fork stands: the gate is the world choice
    const prevDepth = game.depth;
    game.descendPortal({ theme });
    game.depth = prevDepth;
    game.recomputeScale();
  });

  // No show/hide of its own: the panel rides the PAUSED overlay, which
  // ui.js already shows only in mode 'paused'. The title badge is the
  // other debug-only surface (built above).
}
