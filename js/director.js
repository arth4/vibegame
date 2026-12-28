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
    warned: false,    // the pre-warning rumble has fired for the current window
  };
}

// b59.27 (player, device): wave size vs the arrival rate — 1→2→3→4.
// Exported pure so the smoke pins the step shape the player called for.
export function spawnBatch(rate) {
  return 1 + (rate > 2 ? 1 : 0) + (rate > 3 ? 1 : 0) + (rate > 4.5 ? 1 : 0);
}

// Difficulty multipliers for the current depth + elapsed time.
export function depthScale(depth, time) {
  const t = time / 60; // minutes
  return {
    // b59.36 (player, device: "might be too steep" — then, on the curve:
    // "remove the minutes term, just go off depth"). Swarm HP is now a pure
    // depth ladder: +0.6 per depth, no time creep. The old curve stacked a
    // 0.45/min term on top of the 0.55/depth step, so by 15 minutes in,
    // TIME outgrew DEPTH (a slow player at depth 5 was fighting depth-15
    // bodies without having descended — and a lingerer paid forever).
    // Depth-only: what you're fighting is a function of WHERE you are,
    // period. +0.6 ≈ half the old effective per-depth growth (0.55 + the
    // ~0.68 the minute term added every 90s descent): d2 = 1.6× (was 2.2×
    // — the old first-descent cliff), d10 = 6.4× (was ~12×), d20 = 12.4×
    // (was ~24×). The Warden keeps its own exponential (7500 × 1.5^d) —
    // the boss curve was tuned separately and stays.
    hp: 1 + (depth - 1) * 0.6,
    speed: 1 + (depth - 1) * 0.06 + t * 0.04,
    dmg: 1 + (depth - 1) * 0.3 + t * 0.22,
    // b59.27 (player, device): the 1→2 descent felt like a cliff. The
    // per-level rate step was +0.45 — halved to +0.35 here, and the batch
    // step below goes 1→2→3→4 instead of 1→3→4, so the descent lands as
    // a 2× batch step at most, not a 3× one. b59.30 (player, device):
    // "the increase in creatures per level is still too extreme — maybe
    // quarter it." The DEPTH term is quartered again: 0.35 → 0.0875. The
    // per-level step now shortens the interval by ~8% and only nudges the
    // batch dial — the arrival ramp within a level (the t*0.5 time term)
    // does the real work, so a descent no longer reads as "more things".
    rate: 1 + (depth - 1) * 0.0875 + t * 0.5,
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

  // Portal acts (R39): while the portal stands, the waiting room owns the
  // arena — the 90s clock is frozen and nothing spawns (no normal, no
  // siege, no Warden). The descent (game.descendPortal) restarts the clock
  // and re-keys the rhythm window.
  if (game.portals.length) return; // the forked descent (R57): one or two gates

  // Warden cadence. Portal acts: the tick no longer advances the depth —
  // that happens through the portal. The tick is now purely the heartbeat:
  // each act ends with a Warden at the 90s mark of that depth.
  game.depthTimer += dt;
  if (game.depthTimer >= CFG.depth.every) {
    game.depthTimer -= CFG.depth.every;
    if (game.depth % CFG.depth.bossEvery === 0 && !game.bossAlive()) spawnWarden(game);
  }

  // Timestamp the Warden's death (depthTimer space). Must run BEFORE the
  // calm/boss early-returns: on the first frame after a kill, calmT>0 and the
  // boss is already dead. The rhythm window starts at the kill, not the depth
  // mark — the exhale has to follow the fight.
  const alive = game.bossAlive();
  if (d.bossWas && !alive) d.bossDownAt = game.depthTimer;
  d.bossWas = alive;

  // Warden pre-warning (R47 player call: "enemies less and less then a warden
  // suddenly appeared"): the last `warn` seconds of a boss depth run a
  // building herald — red edge pulse (render), rumble (audio, once at the
  // start), rising tremor. Runs BEFORE the calm/boss early returns; it goes
  // to 0 the same frame the Warden spawns (alive flips, else-branch). While
  // the portal owns the clock the early return above FREEZES the field
  // (not decays it); it clears on the next act's first frame, when
  // toWarden is 90 again.
  const toWarden = CFG.depth.every - game.depthTimer;
  const bossDue = !alive && (game.depth % CFG.depth.bossEvery === 0);
  if (bossDue && toWarden <= CFG.warden.warn && toWarden > 0) {
    game.wardenWarn = toWarden;
    const u = 1 - toWarden / CFG.warden.warn; // 0 → 1 as arrival nears
    if (!d.warned) { d.warned = true; game.audio.play('wardenRumble'); game.addShake(6); }
    else game.addShake(1.5 + 2.5 * u);
  } else {
    d.warned = false;
    game.wardenWarn = 0;
  }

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
    // worldTune().spawn divides the density in BEFORE the floor clamp, so a
    // "fewer" world (ocean 0.7) only lengthens the interval toward intervalMax
    // — it can never push past the same floor the unmodified sim uses.
    const interval = clamp(1.5 / (ds.rate * worldTune(game).spawn) / depthEnv(game, d), CFG.spawn.intervalFloor, CFG.spawn.intervalMax);
    d.timer = interval * rand(0.7, 1.2);
    // One difficulty dial (ds.rate) drives both tempo and wave size; the old
    // depth>3 term double-counted depth and left minutes 1-3 at batch 1.
    // b59.27 (player, device): stepped 1→2→3→4 — the old 1→3 jump fired
    // at the exact moment the 1→2 descent shortened the interval, which
    // is why level 2 read as "a wall of enemies" (a ~4× arrival cliff).
    const batch = spawnBatch(ds.rate);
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
      // b59.39: the wall you break is HEARD in the floor before you see it
      // close — one low gathering rumble per siege (4s guard in the audio).
      game.audio.play('siege');
      const kind = siegeKind(game);
      const n = Math.round(CFG.rhythm.siegeN * rand(0.8, 1.2)); // 4-6
      for (let i = 0; i < n && game.enemies.length < CFG.spawn.maxConcurrent; i++) spawnOne(game, d, kind);
    }
  }
}

// World tuning (R43, OCEAN is the first consumer): a per-world data knob in
// the env table that adjusts SPAWN DENSITY and CREATURE SCALE. The rules stay
// byte-identical — this only rescales the same spawn/damage math, so the sim
// is a parameterized version of itself, not a different game. `spawn`
// multiplies density (0.7 = 30% fewer, the interval is divided by it);
// `scale` makes creatures bigger + tougher + slower (radius and hp × scale,
// speed ÷ scale) so a "bigger, slower, fewer" world like the ocean stays
// balanced by construction. Case N gates the range so a tune block can't
// quietly break balance (a 5× scale would be a different game).
function worldTune(game) {
  const t = (CFG.themes.worlds[game.theme] || {}).tune;
  return { spawn: t && t.spawn ? t.spawn : 1, scale: t && t.scale ? t.scale : 1 };
}
// Apply the scale half after speed is set (it divides speed by scale).
function applyWorldTune(e, game) {
  const s = worldTune(game).scale;
  if (s === 1) return;
  e.radius *= s;
  e.hp *= s;
  e.maxHp *= s;
  e.speed /= s; // bigger, slower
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
  applyWorldTune(e, game);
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
// Husk (85hp, the actual tank) once unlocked, spitter next (b59.23: a wall
// of lunging mouths, not a wall of bullets); early runs (depth 1) fall back
// to the regular pool, since nothing tanky exists yet.
function siegeKind(game) {
  const t = game.time;
  for (const k of ['husk', 'spitter']) { const c = CFG.creatures[k]; if (!c.unlock || t >= c.unlock) return k; }
  return pickKind(game);
}

// R59.19 (QA backfill): the phase plan as a pure function — depth → how
// many HP bands this Warden has, and the threshold fractions to enter
// each band. Exported so smoke can test the REAL derivation (the depth→pc
// boundary table and the ths formula) instead of a re-implemented copy.
export function wardenPhasePlan(depth) {
  const pc = (CFG.warden.phases.count.find(([d]) => depth <= d) || [0, 1])[1];
  return { count: pc, ths: Array.from({ length: pc - 1 }, (_, i) => (pc - 1 - i) / pc) };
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
  applyWorldTune(e, game); // the ocean's Warden is THE GREAT WHITE — bigger + slower
  // R59.19: the PHASE SPINE. How many HP bands this Warden has (deeper =
  // more bands = a longer read), the threshold fractions (entering phase p
  // is frac ≤ (N−p)/N — for N=4 that's 3/4, 2/4, 1/4, the existing beat
  // marks), and the BASE stats the tiers rescale from. baseDmg/baseSpeed are
  // captured AFTER applyWorldTune so the world's scale survives the shifts.
  const plan = wardenPhasePlan(game.depth);
  e.phaseCount = plan.count;
  e.phase = 0;
  e.phaseThs = plan.ths;
  e.baseDmg = e.dmg;
  e.baseSpeed = e.speed;
  e.restT = 0;
  game.enemies.push(e);
  // R59.15 (device): "it died very quickly. I think there were too many
  // enemies" — the Warden OWNS the arena: everything left over from the
  // descent dissolves into light-motes the instant it arrives (the same
  // release the Warden's death already gives — the same motes, dropped at
  // the arrival instead of the kill, so the XP economy is unchanged). The
  // heartbeat already pauses normal spawns for the fight; now the field is
  // clean too, so the player's chain/AoE can't bounce off the swarm into
  // the boss — the Warden takes only the hits it is aimed for.
  game.clearField();
  game.audio.play('boss');
  game.addShake(10);
  game.flash(0.2, c.color);
  game.emit('boss', e);
}
