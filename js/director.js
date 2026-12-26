// director.js — wave/difficulty director. Chooses what spawns, when, how hard
// the "depth" is, and drives the Warden heartbeat: normal spawning pauses while
// a Warden is alive, and a short calm follows each clear. Pure logic.

import { rand, choice, TAU, clamp, lerp } from './util.js';
import { CFG } from './config.js';
import { makeEnemy } from './entities.js';

export function makeDirector() {
  return {
    timer: CFG.spawn.initialDelay,
    warmup: 4,
    bossDownAt: null, // depthTimer of the last Warden death — the rhythm window starts at the kill
    bossWas: false,   // was a Warden alive last frame (transition detection for bossDownAt)
    sieged: false,    // the one-shot siege has fired this depth
  };
}

// Difficulty multipliers for the current depth + elapsed time.
export function depthScale(depth, time) {
  const t = time / 60; // minutes
  return {
    hp: 1 + (depth - 1) * 0.55 + t * 0.45,
    speed: 1 + (depth - 1) * 0.06 + t * 0.04,
    dmg: 1 + (depth - 1) * 0.3 + t * 0.22,
    rate: 1 + (depth - 1) * 0.45 + t * 0.5,
  };
}

// Rhythm envelope: the RATE multiplier for normal spawns, keyed on time into
// the post-boss window (Warden death -> next Warden). quiet -> surge ramp ->
// hold. The one-shot siege is a discrete batch, not a rate (fired in
// directorUpdate). Only ever called when spawning is active (no boss alive,
// no calm), so t >= 0 here. No game field needed for the window start: the
// director timestamps the Warden death on its own state (d.bossDownAt).
// The exhale follows the FIGHT: before any Warden has died (depth 1, whose
// first boss arrives at t=90) there is nothing to recover from, so the
// opening stays flat — a x0.5 breather at t=0 starves the killer's glow
// income in the run's most fragile minutes (QA: case D dimmed 31-33% of
// frames; the opening must be the pre-R30 opening).
export function depthEnv(game, d) {
  const R = CFG.rhythm;
  const t = game.depthTimer - (d.bossDownAt ?? 0);
  if (d.bossDownAt === null) {
    const u = clamp((t - R.quiet) / R.surge, 0, 1); // flat -> surge, no quiet
    return u < 1 ? lerp(1, R.surgeMul, u) : R.holdMul;
  }
  if (t <= R.quiet) return R.quietMul;
  const u = clamp((t - R.quiet) / R.surge, 0, 1);
  return u < 1 ? lerp(R.quietMul, R.surgeMul, u) : R.holdMul;
}

export function directorUpdate(d, game, dt) {
  const ds = game.depthScale;

  // Depth / boss cadence
  game.depthTimer += dt;
  if (game.depthTimer >= CFG.depth.every) {
    game.depthTimer -= CFG.depth.every;
    game.depth++;
    game.recomputeScale();
    game.audio.play('depth');
    game.addShake(14);
    game.flash(0.15, game.depthColor());
    // A Warden is the heartbeat of each depth — only if none is alive.
    if (game.depth % CFG.depth.bossEvery === 0 && !game.bossAlive()) spawnWarden(game);
    d.sieged = false;   // one siege per depth
    d.bossDownAt = null; // new depth = new window: a stale timestamp from the
    // previous cycle's depthTimer base would key the envelope wrong (a
    // boss-less depth, if bossEvery ever > 1, would sit in quiet forever).
    game.emit('depth', game.depth);
  }

  // Timestamp the Warden's death (depthTimer space). Must run BEFORE the
  // calm/boss early-returns: on the first frame after a kill, calmT>0 and the
  // boss is already dead. The rhythm window starts at the kill, not the depth
  // mark — the exhale has to follow the fight.
  const alive = game.bossAlive();
  if (d.bossWas && !alive) d.bossDownAt = game.depthTimer;
  d.bossWas = alive;

  // Calm after a clear
  if (game.calmT > 0) { game.calmT -= dt; return; }

  // Heartbeat: no normal spawns while a Warden is alive — focus the boss.
  if (alive) return;

  // Continuous spawns (gentle ramp, floored interval, small batches)
  d.timer -= dt;
  const budget = CFG.spawn.maxConcurrent - game.enemies.length;
  if (d.timer <= 0 && budget > 0) {
    // The rhythm envelope multiplies the SPAWN RATE: divided in BEFORE the
    // clamp so it can never push the interval below intervalFloor (or above
    // intervalMax). Worst case is surge peak (x1.25): the interval bottoms out
    // at exactly intervalFloor — the same floor the unmodified sim already
    // produces (45-58 concurrent, measured), so the env can never push
    // maxConcurrent past what the floor allows, let alone near the 120 cap.
    const interval = clamp(1.5 / ds.rate / depthEnv(game, d), CFG.spawn.intervalFloor, CFG.spawn.intervalMax);
    d.timer = interval * rand(0.7, 1.2);
    // One difficulty dial (ds.rate) drives both tempo and wave size; the old
    // depth>3 term double-counted depth and left minutes 1-3 at batch 1.
    const batch = 1 + (ds.rate > 2 ? 2 : 0) + (ds.rate > 4 ? 1 : 0);
    for (let i = 0; i < batch && game.enemies.length < CFG.spawn.maxConcurrent; i++) spawnOne(game, d);
  }

  // Siege: one heavy batch per depth, at ~55% of the way through the post-boss
  // window. A single visible event — the "wall you break" that makes the
  // quiet->surge->hold arc legible. Never fires while a boss is alive or in
  // calm (those return above), so it always lands in the normal-spawn window.
  if (!d.sieged) {
    const start = d.bossDownAt ?? 0; // depth 1: the whole depth is the window
    const win = CFG.depth.every - start;
    if (game.depthTimer - start >= CFG.rhythm.siegeAt * win) {
      d.sieged = true;
      const kind = siegeKind(game);
      const n = Math.round(CFG.rhythm.siegeN * rand(0.8, 1.2)); // 4-6
      for (let i = 0; i < n && game.enemies.length < CFG.spawn.maxConcurrent; i++) spawnOne(game, d, kind);
    }
  }
}

function spawnOne(game, d, kind) {
  kind = kind || pickKind(game);
  const c = CFG.creatures[kind];
  const a = rand(0, TAU);
  // Warm the arena: the first few spawns appear closer so the opening isn't dead air.
  const r = game.spawnRadius * (d.warmup > 0 ? 0.62 : 1);
  if (d.warmup > 0) d.warmup--;
  const x = game.player.x + Math.cos(a) * r;
  const y = game.player.y + Math.sin(a) * r;
  const e = makeEnemy(kind, x, y, game.depthScale.hp);
  e.speed = c.speed * game.depthScale.speed;
  e.dmg = c.dmg * game.depthScale.dmg;
  game.enemies.push(e);
}

function pickKind(game) {
  const t = game.time;
  const pool = [];
  for (const kind in CFG.creatures) {
    const c = CFG.creatures[kind];
    if (c.boss) continue;
    if (c.unlock && t < c.unlock) continue;
    for (let i = 0; i < c.weight; i++) pool.push(kind);
  }
  return choice(pool);
}

// The siege is a wall, not a mixed wave: one tanky kind for the whole batch.
// Husk (85hp, the actual tank) once unlocked, spitter next; early runs
// (depth 1) fall back to the regular pool, since nothing tanky exists yet.
function siegeKind(game) {
  const t = game.time;
  for (const k of ['husk', 'spitter']) { const c = CFG.creatures[k]; if (!c.unlock || t >= c.unlock) return k; }
  return pickKind(game);
}

function spawnWarden(game) {
  const c = CFG.creatures.warden;
  const a = rand(0, TAU);
  const x = game.player.x + Math.cos(a) * game.spawnRadius;
  const y = game.player.y + Math.sin(a) * game.spawnRadius;
  const e = makeEnemy('warden', x, y, 1);
  e.arch = Math.min(3, Math.ceil(game.depth / 3)); // A1 d1-3, A2 d4-6, A3 d7+ — each archetype adds one verb (FE variety)
  e.hp = c.hp * Math.pow(CFG.warden.hpGrowth, game.depth - 1); // exponential: see config comment
  e.maxHp = e.hp;
  e.speed = c.speed * game.depthScale.speed;
  e.dmg = c.dmg * game.depthScale.dmg;
  game.enemies.push(e);
  game.audio.play('boss');
  game.addShake(10);
  game.flash(0.2, c.color);
  game.emit('boss', e);
}
