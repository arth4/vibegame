// director.js — wave/difficulty director. Chooses what spawns, when, and how
// hard the "depth" is. Pure logic; driven by Game.update().

import { rand, choice, TAU } from './util.js';
import { CFG } from './config.js';
import { makeEnemy } from './entities.js';

export function makeDirector() {
  return {
    timer: CFG.spawn.initialDelay,
  };
}

// Difficulty multipliers for the current depth + elapsed time.
export function depthScale(depth, time) {
  const t = time / 60; // minutes
  return {
    hp: 1 + (depth - 1) * 0.55 + t * 0.55,
    speed: 1 + (depth - 1) * 0.06 + t * 0.05,
    dmg: 1 + (depth - 1) * 0.35 + t * 0.3,
    rate: 1 + (depth - 1) * 0.5 + t * 0.7, // spawn rate multiplier
  };
}

export function directorUpdate(d, game, dt) {
  const ds = game.depthScale;
  const p = game.player;

  // Depth / boss cadence
  game.depthTimer += dt;
  if (game.depthTimer >= CFG.depth.every) {
    game.depthTimer -= CFG.depth.every;
    game.depth++;
    game.recomputeScale();
    game.audio.play('depth');
    game.addShake(14);
    game.flash(0.15, game.depthColor());
    if (game.depth % CFG.depth.bossEvery === 0) spawnWarden(game);
    game.emit('depth', game.depth);
  }

  // Continuous spawns
  d.timer -= dt;
  const budget = CFG.spawn.maxConcurrent - game.enemies.length;
  if (d.timer <= 0 && budget > 0) {
    // spawn interval shrinks as difficulty rises
    const base = 1.5;
    const interval = base / ds.rate;
    d.timer = interval * rand(0.7, 1.2);
    const batch = Math.min(budget, 1 + Math.floor((ds.rate - 1) * 0.6) + (game.depth > 2 ? 1 : 0));
    for (let i = 0; i < batch; i++) spawnOne(game);
  }
}

function spawnOne(game) {
  const kind = pickKind(game);
  const c = CFG.creatures[kind];
  // appear just outside the camera, around the player
  const a = rand(0, TAU);
  const r = game.spawnRadius; // half-diagonal + margin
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
  const e = makeEnemy('warden', x, y, game.depthScale.hp);
  e.speed = c.speed * game.depthScale.speed;
  e.dmg = c.dmg * game.depthScale.dmg;
  game.warden = e;
  game.enemies.push(e);
  game.audio.play('boss');
  game.addShake(10);
  game.flash(0.2, c.color);
  game.emit('boss', e);
}
