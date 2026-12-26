// smoke.mjs — headless simulation of the core loop. Runs the real Game class in
// Node with scripted input and asserts the sim stays sane AND that the key FUN
// properties the Fun Evaluator called out actually hold:
//   A: a passive player dies (baseline pressure).
//   B: an invincible player crosses into depth 2 and fights the Warden (no crash).
//   C: a "skilled" player survives 5 min — and we MEASURE: the field is a horde
//      (not an immovable wall), level-ups keep arriving, each Warden fight is a
//      real but bounded fight, the field clears on Warden death, and the beacon
//      (kill-streak) is actually reachable.
//
// Run:  "<node>" test/smoke.mjs
import { Game } from '../js/game.js';
import { CFG } from '../js/config.js';
import { makeEnemy } from '../js/entities.js';

let failures = 0;
const assert = (cond, msg) => { if (!cond) { failures++; console.error('  FAIL: ' + msg); } };
const finite = (n) => Number.isFinite(n);
const median = (a) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function makeGame() {
  const g = new Game();
  const ev = { levelup: 0, depth: 0, boss: 0, bossdown: 0, gameover: null };
  g.on('levelup', (opts) => { ev.levelup++; assert(Array.isArray(opts) && opts.length >= 1, 'levelup emits options'); });
  g.on('depth', (d) => { ev.depth++; assert(d >= 2, 'depth event has depth'); });
  g.on('boss', () => { ev.boss++; });
  g.on('gameover', (s) => { ev.gameover = s; });
  g.setCamera(1280, 720);
  return { g, ev };
}

function scriptedInput(g, i, t) {
  const a = t * 0.9;
  const vx = Math.cos(a), vy = Math.sin(a * 1.7);
  g.input.right = vx > 0.15; g.input.left = vx < -0.15;
  g.input.down = vy > 0.15; g.input.up = vy < -0.15;
  g.input.dash = (i % 150) < 4;
}

function checkState(g) {
  assert(finite(g.player.x) && finite(g.player.y), 'player pos finite');
  for (const e of g.enemies) if (!finite(e.x) || !finite(e.y)) { assert(false, 'enemy pos finite'); break; }
  assert(g.enemies.length <= 400, `enemies bounded (${g.enemies.length})`);
  assert(g.projectiles.length <= 420, `projectiles bounded (${g.projectiles.length})`);
  assert(g.particles.length <= 600, `particles bounded (${g.particles.length})`);
  assert(g.enemyProjectiles.length <= 280, `enemy projectiles bounded (${g.enemyProjectiles.length})`);
  assert(g.motes.length <= CFG.fx.maxMotes + 5, `motes bounded (${g.motes.length})`);
  assert(g.mode !== 'levelup', 'not stuck in levelup');
}

// --- A: death path (a sitting duck that doesn't play dies) -------------------
{
  const { g, ev } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 15; p.hp = 15; p.stats.regen = 0; p.xpNext = 1e9; // no upgrades, no regen, doesn't move
  const dt = 1 / 60;
  let t = 0;
  for (let i = 0; i < 180 * 60; i++) {
    g.input.up = g.input.down = g.input.left = g.input.right = g.input.dash = false;
    g.update(dt); t += dt;
    if (g.mode === 'gameover') break;
  }
  for (let i = 0; i < 120; i++) g.update(dt);
  checkState(g);
  assert(g.mode === 'gameover', `A: a sitting duck dies (mode ${g.mode})`);
  assert(ev.gameover, 'A: gameover event fired');
  console.log(`A sitting-duck | died @${t.toFixed(0)}s kills=${g.kills} score=${g.score}`);
}

// --- B: invincible, crosses depth + Warden ----------------------------------
{
  const { g, ev } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6;
  Object.assign(p.stats, { damage: 8000, fireRate: 12, projCount: 10, pierce: 5, speed: 500, dashCdMax: 0.1, aoeRadius: 120, aoeDmg: 500 });
  const dt = 1 / 60;
  let t = 0;
  for (let i = 0; i < 170 * 60; i++) { scriptedInput(g, i, t); g.update(dt); t += dt; p.hp = p.maxHp; if (g.mode === 'levelup') g.chooseMutation((Math.random() * g.levelUpOptions.length) | 0); }
  let guardB = 0; while (g.mode === 'levelup' && guardB++ < 60) g.chooseMutation((Math.random() * g.levelUpOptions.length) | 0);
  for (let i = 0; i < 120; i++) g.update(dt);
  guardB = 0; while (g.mode === 'levelup' && guardB++ < 60) g.chooseMutation((Math.random() * g.levelUpOptions.length) | 0); // settle can trigger fresh level-ups (magnet)
  checkState(g);
  assert(g.depth >= 2, `B: crossed into depth 2+ (depth ${g.depth})`);
  assert(ev.boss >= 1, `B: a Warden spawned (boss events ${ev.boss})`);
  assert(g.mode === 'playing', `B: still alive (mode ${g.mode})`);
  console.log(`B invincible | t=${t.toFixed(0)}s depth=${g.depth} kills=${g.kills} bosses=${ev.boss}`);
}

// --- C: skilled player — measure the fun properties --------------------------
{
  const { g } = makeGame();
  g.start();
  const p = g.player;
  // A competent mid-game build (not godlike): enough to hold the line and kite.
  Object.assign(p.stats, { damage: 45, fireRate: 4, projCount: 2, pierce: 1, speed: 300, dashCdMax: 0.5 });
  p.maxHp = 220; p.hp = 220; p.stats.regen = 8;

  let bossSpawnAt = -1;
  const fights = [];
  let clearLeft = -1;
  g.on('boss', () => { bossSpawnAt = g.time; });
  g.on('bossdown', () => {
    if (bossSpawnAt >= 0) { fights.push(g.time - bossSpawnAt); bossSpawnAt = -1; }
    clearLeft = g.enemies.length; // read right after the clear
  });

  const dt = 1 / 60;
  const frames = 300 * 60; // 5 minutes
  let t = 0, maxConc = 0, maxBeacon = 0;
  const levelTimes = [];
  for (let i = 0; i < frames; i++) {
    scriptedInput(g, i, t);
    g.update(dt);
    t += dt;
    if (g.mode === 'levelup') { levelTimes.push(t); g.chooseMutation((Math.random() * g.levelUpOptions.length) | 0); }
    maxConc = Math.max(maxConc, g.enemies.length);
    maxBeacon = Math.max(maxBeacon, g.streakMult);
    if (g.mode === 'gameover') break;
  }
  // A real player clicks through any pending level-ups; do the same for a clean end state.
  let guard = 0;
  while (g.mode === 'levelup' && guard++ < 60) g.chooseMutation((Math.random() * g.levelUpOptions.length) | 0);
  for (let i = 0; i < 120; i++) g.update(dt);
  guard = 0; while (g.mode === 'levelup' && guard++ < 60) g.chooseMutation((Math.random() * g.levelUpOptions.length) | 0); // settle can trigger fresh level-ups (Warden-clear XP)
  checkState(g);

  const gaps = [];
  for (let i = 1; i < levelTimes.length; i++) gaps.push(levelTimes[i] - levelTimes[i - 1]);
  const maxFight = fights.length ? Math.max(...fights) : 0;

  console.log(`C skilled  | t=${t.toFixed(0)}s lvl=${p.level} depth=${g.depth} kills=${g.kills} score=${g.score} mode=${g.mode}`);
  console.log(`            maxConcurrent=${maxConc} (cap ${CFG.spawn.maxConcurrent})  medianLevelGap=${median(gaps).toFixed(0)}s  levelups=${levelTimes.length}`);
  console.log(`            wardenFights=[${fights.map(f => f.toFixed(0)).join(', ')}]s  fieldAfterWarden=${clearLeft}  maxBeacon=${maxBeacon.toFixed(2)}`);

  assert(g.mode === 'playing', `C: skilled player survives 5 min (mode ${g.mode})`);
  assert(maxConc < CFG.spawn.maxConcurrent - 5, `C: field is a horde, not a wall (max ${maxConc} < cap ${CFG.spawn.maxConcurrent})`);
  assert(levelTimes.length >= 8, `C: level-ups keep arriving (got ${levelTimes.length})`);
  assert(median(gaps) < 90, `C: median time-to-level < 90s (got ${median(gaps).toFixed(0)}s)`);
  assert(fights.length >= 1, `C: at least one Warden fight happened (got ${fights.length})`);
  assert(maxFight >= 4 && maxFight < 150, `C: Warden fight is a real, bounded fight (max ${maxFight.toFixed(0)}s)`);
  assert(clearLeft >= 0 && clearLeft < 12, `C: field clears on Warden death (left ${clearLeft})`);
  assert(maxBeacon > 0.5, `C: the beacon is reachable (max ${maxBeacon.toFixed(2)})`);
  assert(g.dim === false, 'C: a killing player keeps their glow (not dim at end)');
}

// --- D: glow — light is fuel ------------------------------------------------
{
  const dt = 1 / 60;
  // Starved + untouchable ghost: with no kills the glow must fail to dim, and
  // a blind Warden must NOT be skippable — it homes in on the dimmed player.
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.stats.damage = 0; p.xpNext = 1e9;
    for (let i = 0; i < 20 * 60; i++) {
      g.input.up = g.input.down = g.input.left = g.input.right = false;
      g.update(dt);
    }
    assert(g.dim === true, `D: a starved player fails to dim (glow ${g.glow.toFixed(0)}, dim ${g.dim})`);
    assert(g.glow < 30, `D: glow stays low when starved (${g.glow.toFixed(0)})`);
    // Lost enemies re-acquire when the player steps back into their sight.
    const lost = g.enemies.find((e) => !e.boss && e.lost);
    assert(!!lost, 'D: a lost enemy exists to test re-acquire');
    if (lost) {
      const d0 = Math.hypot(lost.x - p.x, lost.y - p.y);
      p.x = lost.x + 100; p.y = lost.y;
      for (let i = 0; i < 30; i++) g.update(dt);
      const d1 = Math.hypot(lost.x - p.x, lost.y - p.y);
      assert(lost.lost === false && d1 < d0, `D: lost enemy re-acquires and resumes chase (${d0.toFixed(0)} -> ${d1.toFixed(0)}px)`);
    }
    // Run to the first heartbeat: the Warden spawns, goes blind, and must find the ghost.
    for (let i = 0; i < (135 - 20) * 60; i++) g.update(dt);
    const w = g.enemies.find((e) => e.boss);
    assert(!!w, 'D: the Warden arrives even while dim');
    if (w) {
      const wd = Math.hypot(w.x - p.x, w.y - p.y);
      assert(w.blind === true && wd < 700, `D: the blind Warden homes in on the dimmed player (dist ${wd.toFixed(0)}px)`);
    }
  }
  // And a killing player rarely dims: kills + motes outpace the decay.
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6;
    let dimFrames = 0, t = 0;
    const frames = 120 * 60;
    for (let i = 0; i < frames; i++) {
      scriptedInput(g, i, t); g.update(dt); t += dt; p.hp = p.maxHp;
      if (g.dim) dimFrames++;
      if (g.mode === 'levelup') g.chooseMutation((Math.random() * g.levelUpOptions.length) | 0);
    }
    assert(dimFrames < frames * 0.1, `D: a killing player rarely dims (${dimFrames}/${frames} frames)`);
  }
  console.log(`D glow     | (see asserts) starved dims, killers don't`);
}

// --- E: Warden shockwave — the A2 signature verb must actually fire (R28) ----
// Without this, a regression that stops the wave from ever firing (or from ever
// dealing damage) would pass A-D silently. Deterministic: force the wind-up.
{
  const { g } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6; p.stats.damage = 0; p.stats.regen = 0; p.xpNext = 1e9;
  const w = makeEnemy('warden', p.x + 120, p.y, 1);
  w.arch = 2;                      // A2 owns the shockwave verb
  w.state = 'shockwave';           // force the wind-up (stateT 0.05 -> fires in ~3 frames)
  w.stateT = 0.05;
  g.enemies.push(w);
  const dt = 1 / 60;
  let guard = 0;
  while (!g.shockwave && guard++ < 10) g.update(dt);
  assert(!!g.shockwave, 'E: the shockwave fires (game.shockwave set)');
  // The player stands 120px out: the ring's hit band (r ± 26) crosses them.
  const expect = CFG.warden.shockwave.dmg * g.depthScale.dmg;
  // Kill the boss mid-ring: the wave is a world hazard and must survive its caster.
  if (g.shockwave) g.damageEnemy(w, 1e9);
  assert(!!g.shockwave, 'E: a fired ring survives its boss dying');
  const hp0 = p.hp;
  let frames = 0;
  while (g.shockwave && frames++ < 120) g.update(dt);
  assert(g.shockwave === null, `E: the ring expires after r > max (${frames} frames)`);
  // depthScale.dmg creeps up with time, so compare with a small tolerance
  assert(Math.abs((hp0 - p.hp) - expect) < 0.1, `E: one crossing = exactly one hit (${(hp0 - p.hp).toFixed(2)} vs ${expect.toFixed(2)})`);
  checkState(g);
  console.log(`E shockwave| fired, hit once for ${expect.toFixed(1)}, survived the boss, expired`);
}

console.log(failures === 0 ? 'PASS ✅' : `FAIL ❌ (${failures} failure(s))`);
process.exit(failures === 0 ? 0 : 1);
