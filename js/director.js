// director.js — wave/difficulty director. Chooses what spawns, when, how hard
// the "depth" is, and drives the Warden heartbeat: normal spawning pauses while
// a Warden is alive, and a short calm follows each clear. Pure logic.

import { rand, choice, TAU, clamp } from './util.js';
import { CFG } from './config.js';
import { makeEnemy } from './entities.js';

export function makeDirector() {
  return { timer: CFG.spawn.initialDelay, warmup: 4 };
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
    game.emit('depth', game.depth);
  }

  // Calm after a clear
  if (game.calmT > 0) { game.calmT -= dt; return; }

  // Heartbeat: no normal spawns while a Warden is alive — focus the boss.
  if (game.bossAlive()) return;

  // Continuous spawns (gentle ramp, floored interval, small batches)
  d.timer -= dt;
  const budget = CFG.spawn.maxConcurrent - game.enemies.length;
  if (d.timer <= 0 && budget > 0) {
    const interval = clamp(1.5 / ds.rate, CFG.spawn.intervalFloor, CFG.spawn.intervalMax);
    d.timer = interval * rand(0.7, 1.2);
    // One difficulty dial (ds.rate) drives both tempo and wave size; the old
    // depth>3 term double-counted depth and left minutes 1-3 at batch 1.
    const batch = 1 + (ds.rate > 2 ? 2 : 0) + (ds.rate > 4 ? 1 : 0);
    for (let i = 0; i < batch && game.enemies.length < CFG.spawn.maxConcurrent; i++) spawnOne(game, d);
  }
}

function spawnOne(game, d) {
  const kind = pickKind(game);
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
