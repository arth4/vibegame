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
    siegeT: 0,        // b59.128: seconds of rate wall left (the siege burst)
    warned: false,    // the pre-warning rumble has fired for the current window
  };
}

// b59.27 (player, device): wave size vs the arrival rate — 1→2→3→4.
// Exported pure so the smoke pins the step shape the player called for.
export function spawnBatch(rate) {
  return 1 + (rate > 2 ? 1 : 0) + (rate > 3 ? 1 : 0) + (rate > 4.5 ? 1 : 0);
}

// Difficulty multipliers for the current depth — and ONLY the depth.
// b59.36 (player, device: "might be too steep" → "remove the minutes term,
// just go off depth") took the time creep off the HP line, but speed,
// damage and spawn rate kept theirs — so a lingerer's bodies were faster,
// harder and denser the longer the run lived, no matter where they stood.
// b59.41 (player: "Didn't I say to remove the minutes coefficient?"):
// the call now holds for ALL FOUR dials. What you fight is a function of
// WHERE you are, period — a slow player at depth 5 fights depth-5 bodies.
// Within-level pressure comes from the rhythm envelope (quiet/surge/
// siege/hold), not from the clock. (Creature UNLOCKS in pickKind/siegeKind
// still key on run time — that's variety, new kinds arriving, not difficulty.)
// b59.77 (player: "Increase the enemy spawning rate a bit more" → "0.5"):
// the depth step 0.2 → 0.5 (b59.54's 0.2, b59.27/b59.30's flat 0.0875
// before that). One constant, two consumers (the baseline below, the live
// ramp in directorUpdate) — the d1 door STAYS 1.0 (the FE b59.15 learnable
// opening: the step multiplies depth−1), d10's baseline 2.8 → 5.5,
// d20 4.8 → 10.5. The same dial drives wave size (spawnBatch's thresholds
// ride ds.rate), so batches step up earlier (2-up mid-d3, 3-up mid-d5,
// 4-up mid-d8); at depth the interval bottoms out at intervalFloor (0.25s)
// and the dial keeps working through the wave size instead.
const RATE_STEP = 0.5;

export function depthScale(depth) {
  return {
    // Swarm HP ladder (b59.36): +0.6/depth ≈ half the old effective
    // per-depth growth: d2 = 1.6×, d10 = 6.4×, d20 = 12.4× (was ~2.2×/
    // ~12×/~24× with the minutes term). The Warden keeps its own HP curve
    // (the hpEarly table, b59.41) — the boss is tuned separately.
    hp: 1 + (depth - 1) * 0.6,
    // Speed/damage: the old +0.04/min and +0.22/min creep is GONE (b59.41,
    // the depth-only call held for every dial): a depth-5 fight is the
    // same fight at minute 3 or minute 20.
    speed: 1 + (depth - 1) * 0.06,
    // b59.55 (player, option 2 of the damage audit): the damage step is
    // 0.3 → 0.2 — the whole ladder (Warden AND swarm) climbs gentler:
    // d14 4.9× → 3.6×, d20 6.7× → 4.8×. Paired with the Warden base
    // 26 → 12 and the phase tiers' dmg ×1, the d20 Warden's heaviest hit
    // (the drop, ×1.8) lands around 100 — a bare pool.
    dmg: 1 + (depth - 1) * 0.2,
    // b59.54 (player: "increase the coefficient on the depth but also
    // lerp it"): this is the level's t=0 BASELINE — directorUpdate rewrites
    // .rate every frame with t = depthTimer/90, so the rate ramps within
    // the level from 1 + (depth−1)×RATE_STEP (the door) to
    // 1 + depth×RATE_STEP (the Warden mark — bossEvery 1, every level ends
    // at the tick), and the next level opens exactly where this one ended:
    // a continuous descent, no per-level step. (Replaces the flat 0.0875
    // step of b59.27/b59.30; the step is 0.5 as of b59.77.)
    rate: 1 + (depth - 1) * RATE_STEP,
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
  if (game.stressMode) {
    // b60 (debug stress bench): the clock holds at the TOP of the level's
    // rate ramp (t = 1 — the densest spawn rate of the d20 table) and never
    // ticks a Warden (no Warden → no portals → the field stands until
    // pause → QUIT). The bench measures the full build under d20 pressure.
    game.depthTimer = Math.min(game.depthTimer + dt, CFG.depth.every);
  } else {
    game.depthTimer += dt;
    if (game.depthTimer >= CFG.depth.every) {
      game.depthTimer -= CFG.depth.every;
      if (game.depth % CFG.depth.bossEvery === 0 && !game.bossAlive()) spawnWarden(game);
    }
  }
  // b59.54 (player: "t starts at 0 every level and linearly increases
  // such that it hits 1 exactly as the warden spawns, smoothly lerping
  // the rates"): the live rate. t = depthTimer/90 (0 at the level's door,
  // 1 at the tick — the Warden, since bossEvery is 1). The ramp is
  // 1 + (depth−1)×RATE_STEP → 1 + depth×RATE_STEP across the level; the
  // portal handoff is step-free because depth d+1's door is depth d's mark.
  game.depthScale.rate = 1 + (game.depth - 1 + game.depthTimer / CFG.depth.every) * RATE_STEP;

  // Timestamp the Warden's death (depthTimer space). Must run BEFORE the
  // calm/boss early-returns: on the first frame after a kill, calmT>0 and the
  // boss is already dead. The rhythm window starts at the kill, not the depth
  // mark — the exhale has to follow the fight.
  const alive = game.bossAlive();
  if (d.bossWas && !alive) d.bossDownAt = game.depthTimer;
  d.bossWas = alive;

  // Warden pre-warning (R47 player call: "enemies less and less then a warden
  // suddenly appeared"): the last `warn` seconds of a boss depth run a
  // building herald — a rumble (audio, once at the start) + rising tremor.
  // (The old "red edge pulse (render)" is long cut — the b57 reservation:
  // red edges mean ONLY "you are about to die".) Runs BEFORE the calm/boss
  // early returns; it goes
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
  // b59.128 (player): the one-shot siege is now a SHORT RATE WALL — while
  // d.siegeT > 0 the rate runs at siegeBoost× and every tick is the one
  // tanky kind (the "wall you break"). The boost divides into the interval
  // BEFORE the floor clamp, exactly like the rhythm envelope, so it can
  // never push the interval below intervalFloor — deep, where the interval
  // is already at the floor, the wall is "the cap's budget filled with one
  // kind" instead, self-capped by maxConcurrent.
  const inSiege = d.siegeT > 0;
  if (inSiege) d.siegeT -= dt;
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
    const interval = clamp(1.5 / (ds.rate * worldTune(game).spawn) / depthEnv(game, d) / (inSiege ? CFG.rhythm.siegeBoost : 1), CFG.spawn.intervalFloor, CFG.spawn.intervalMax);
    d.timer = interval * rand(0.7, 1.2);
    // One difficulty dial (ds.rate) drives both tempo and wave size; the old
    // depth>3 term double-counted depth and left minutes 1-3 at batch 1.
    // b59.27 (player, device): stepped 1→2→3→4 — the old 1→3 jump fired
    // at the exact moment the 1→2 descent shortened the interval, which
    // is why level 2 read as "a wall of enemies" (a ~4× arrival cliff).
    // b59.54: the live lerp walks the steps WITHIN levels — rate > 2 at
    // d6's door, > 3 at d11's door, > 4.5 at d18's mid: waves 1 → 2 → 3
    // → 4 across the run, each step a gradual thickening, not a cliff.
    const batch = spawnBatch(ds.rate);
    // b59.128: while the wall is up, every tick is the siege kind — the
    // wall is one tanky kind, not a mixed wave.
    const siegeKindNow = inSiege ? siegeKind(game) : undefined;
    for (let i = 0; i < batch && game.enemies.length < CFG.spawn.maxConcurrent; i++) spawnOne(game, d, siegeKindNow);
  }

  // Siege trigger: once per depth, at ~55% of the way through the window it
  // lights the rate wall above (d.siegeT). A single visible event — the
  // "wall you break" that makes the quiet->surge->hold arc legible. Never
  // fires while a boss is alive or in calm (those return above), so it
  // always lands in the normal-spawn window.
  if (!d.sieged) {
    const start = d.bossDownAt ?? 0; // depth 1: the whole depth is the window
    const win = CFG.depth.every - start;
    if (game.depthTimer - start >= CFG.rhythm.siegeAt * win) {
      d.sieged = true;
      d.siegeT = CFG.rhythm.siegeDur;
      // b59.39: the wall you break is HEARD in the floor before you see it
      // close — one low gathering rumble per siege (4s guard in the audio).
      game.audio.play('siege');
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
  return { spawn: t && t.spawn ? t.spawn : 1, scale: t && t.scale ? t.scale : 1, rScale: t && t.rScale ? t.rScale : 1 };
}
// Apply the scale half after speed is set (it divides speed by scale).
// b59.140 (player: "match hitbox to draw (1:1)"): `rScale` is the boss's
// VISIBLE mass — the drawn body scale moved from the render into the sim,
// so the contact radius IS the drawn body (the 1:1 campaign rule, enforced
// by construction: both read the same number). Radius and speed only — the
// fight's tuned numbers stand. Exported so Case S pins the audit table
// (candy 1.3 / space 1.5 / desert 2.16 / numbers 2.0 /
// swamp 1.6 — the spindly stork hugs its body, not its extent / mecha 1.15).
// b60.3 (player, on the 139:15 surfaced run's Warden fight table: d19 14:30,
// d20 9:27, the d10-20 band at 3:43-10:49 — "under 4 minutes" is the target):
// the world scale keeps its MASS (radius) and its PACE (speed) for the
// Warden, but its HP is GONE — the Warden's meat is the depth table alone
// (wardenHp). The big-world Wardens are the same size, the same speed, the
// same damage — just not also tougher. The swarm keeps hp × scale (the
// "bigger + tougher + slower" world identity is a swarm property, not a
// boss property).
export function applyWorldTune(e, game) {
  const tun = worldTune(game);
  const s = tun.scale;
  if (s !== 1) {
    e.radius *= s;
    if (!e.boss) { e.hp *= s; e.maxHp *= s; } // b60.3: the Warden's meat is depth-only
    e.speed /= s; // bigger, slower
  }
  // The boss only — spawnOne applies this to EVERY creature in the world;
  // the swarm keeps its tuned size, the Warden's drawn mass is its own.
  if (tun.rScale !== 1 && e.boss) e.radius *= tun.rScale;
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
  const e = makeEnemy(kind, x, y, swarmScale(game.depth)); // b59.165: the swarm meat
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

// b59.41 (device: "Wardens 2, 3 and 4 die too quickly"): the Warden HP
// curve as a pure function — depths 1-4 run the explicit table (the early
// gates are events, not footnotes: the player's multiplicative build
// outran the old 1.5^(d-1) there), and depth 5+ continues the ×1.5 growth
// from the d4 value. The whole curve rises; the late game doesn't dip.
// (The c.hp base is the table's d1.) Exported so smoke tests the REAL
// derivation, the way wardenPhasePlan is tested.
// b59.163 (player, device on the run-58:23 report: "I felt 10 and 11
// could have had 2x health, by 17 it was better but maybe 1.5x"): the
// MEAT TAPER — d10-11 run 2× the base curve, a straight taper lands
// 1.5× at d17, the cap holds through the d20 finale (the 80s enrage +
// breakdown keeps a long finale a deathmatch, not a slog). d1-d9 are
// byte-identical (validated through the b59.116→b59.141 device rounds;
// the b59.15 d1-2 contract and the d8 anchor stand). Explicit table,
// no formula drift — the smoke pins the per-depth values (Case V).
// b60.3 (player, on the 139:15 surfaced run — the per-depth fight table:
// d10 5:06 … d19 14:30, d20 9:27; ruling: "remove the theme scale from HP,
// aim for under 4 minutes, d1-9 were fine"): the meat bump is a SHAPE —
// the old ×2.0 cliff at d10 (on top of the ×1.2 continuation AND the theme
// scale) is what made d10 jump from the d9's 2:54 to 4:51 and d19 run
// 14:30. The new table tapers ×1.40 (d10-11) down to ×0.53 (d19-20): the
// net late-game HP growth is ×1.2 × (taper ≈ 0.95/depth) ≈ ×1.15/depth,
// under the build's ~×1.2-1.4/depth Warden-DPS growth, so the d10-20
// fights land in the 2:30-3:30 band (estimates from the run's own data,
// see R60.3). d1-9 byte-identical. Two small dips are BY DESIGN (d11→12
// −1.4%, d18→19 −6.5%): the target is a flat fight-time band, not a rising
// one — Case V pins "no dip beyond 10%" instead of strict rise.
const WARDEN_MEAT = { 10: 1.40, 11: 1.40, 12: 1.15, 13: 1.01, 14: 0.96, 15: 0.84, 16: 0.79, 17: 0.75, 18: 0.68, 19: 0.53, 20: 0.53 };
// b59.164 (player: "make wardens more dangerous by scaling their time
// between attacks and move speed, d10 to d20" → "Let's try that"): the
// PRESSURE RAMP — the inter-verb rest tightens ×1.0 → ×0.70 and the
// Warden's base speed climbs ×1.0 → ×1.15 (d20: 120 × 2.14 × 1.15 ≈
// 295 = the player's 290 walk — standing still stops being an option
// at the top of the campaign). The phase tiers + enrage still stack off
// the boosted base (the "stats step off the BASE" contract); per-verb
// cooldowns are untouched (the b59.41 ruling). d1-9 byte-identical.
const WARDEN_PRESSURE = { 10: { rest: 1.00, speed: 1.000 }, 11: { rest: 0.97, speed: 1.015 }, 12: { rest: 0.94, speed: 1.030 }, 13: { rest: 0.91, speed: 1.045 }, 14: { rest: 0.88, speed: 1.060 }, 15: { rest: 0.85, speed: 1.075 }, 16: { rest: 0.82, speed: 1.090 }, 17: { rest: 0.79, speed: 1.105 }, 18: { rest: 0.76, speed: 1.120 }, 19: { rest: 0.73, speed: 1.135 }, 20: { rest: 0.70, speed: 1.150 } };
export function wardenPressure(depth) {
  return WARDEN_PRESSURE[depth] || { rest: 1, speed: 1 };
}
// b59.165 (player, on the same run-58:23 read: "the base enemies also have
// too weak" → the presented taper → "I like the shape, but I think it
// should be stronger boost"): the SWARM MEAT — every non-boss body runs
// the same shape as WARDEN_MEAT, hotter: d10-11 ×2.5, straight taper to
// a ×2.0 hold at d17-20. Applied at the swarm's spawn scale (so the
// Warden's own curve, the nest's tuned mass, and the fission child's
// ×hpMul all ride on top of it, unchanged). d1-9 byte-identical.
const SWARM_MEAT = { 10: 2.5, 11: 2.5, 12: 2.43, 13: 2.36, 14: 2.29, 15: 2.21, 16: 2.14, 17: 2.0, 18: 2.0, 19: 2.0, 20: 2.0 };
export function swarmScale(depth) {
  return depthScale(depth).hp * (SWARM_MEAT[depth] || 1);
}
export function wardenHp(depth) {
  const HE = CFG.warden.hpEarly;
  const base = depth <= HE.length
    ? HE[depth - 1]
    : HE[HE.length - 1] * Math.pow(CFG.warden.hpGrowth, depth - HE.length);
  return base * (WARDEN_MEAT[depth] || 1);
}

function spawnWarden(game) {
  const c = CFG.creatures.warden;
  const a = rand(0, TAU);
  const x = game.player.x + Math.cos(a) * game.spawnRadius;
  const y = game.player.y + Math.sin(a) * game.spawnRadius;
  const e = makeEnemy('warden', x, y, 1);
  e.arch = Math.min(3, Math.ceil(game.depth / 3)); // A1 d1-3, A2 d4-6, A3 d7+ — each archetype adds one verb (FE variety)
  e.hp = wardenHp(game.depth); // b59.41: the table + continued growth (see wardenHp)
  e.maxHp = e.hp;
  const pr = wardenPressure(game.depth); // b59.164: the d10-20 pressure ramp
  e.speed = c.speed * game.depthScale.speed * pr.speed;
  e.restMul = pr.rest; // the inter-verb rest dial (restInterval, entities.js)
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
  // b59.124 (player, device: "the screen flashed red when the neon warden
  // spawned — red flash is reserved for player taking damage"): the
  // arrival flash is RETIRED. It tinted the whole screen the Warden's
  // own colour — and the neon Warden is red — so a boss SPAWNING read
  // exactly like getting hit (the same channel the b59 phase-shift flash
  // broke, ruled on for the shift in b59.114; the arrival never got the
  // same treatment). The arrival is still loud without it: the pre-warning
  // herald (wardenWarn), the arena's rise-in, the field clearing, the
  // heartbeat, and the shake all carry it.
  game.emit('boss', e);
}
