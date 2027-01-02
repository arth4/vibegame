// entities.js — pure data + update logic for creatures, projectiles, motes,
// particles. No DOM/canvas here so the whole simulation runs headless in Node.

import { TAU, rand, chance, dist, angleTo, damp, clamp } from './util.js';
import { CFG } from './config.js';
import { swarmScale } from './director.js'; // b59.165: the swarm meat (runtime use only — the ESM cycle is safe)

// ---------------------------------------------------------------------------
// Enemies
// ---------------------------------------------------------------------------
// b59.27: the angular difference between two LINES — a crack's angle is
// modulo π (a line has no direction), folded to [0, π/2]. Two cracks
// this far apart are not "the same line"; below minAngle they're
// parallel and the floor starts reading as a grid.
function angLineDiff(a, b) {
  let d = Math.abs(a - b) % Math.PI;
  if (d > Math.PI / 2) d = Math.PI - d;
  return d;
}

// b59.27: the stomp's angle — a random line (modulo π) that re-rolls
// against every live crack: no two live cracks run parallel, so the
// floor reads as damage, never as a grid. `rng` is injectable (the smoke
// drives it with a scripted sequence; production passes nothing).
export function stompAngle(game, rng = Math.random) {
  const s = CFG.warden.acts.stomp;
  const live = (game.cracks || []).filter((c) => c.age < c.life);
  // b59.179: a live crack is its L — the re-roll keeps the new angle off
  // BOTH legs, so no two live rails share a direction (the floor reads as
  // damage, never as a grid).
  const clash = (a) => live.some((c) =>
    angLineDiff(a, c.ang) < s.minAngle ||
    (c.ang2 !== undefined && angLineDiff(a, c.ang2) < s.minAngle));
  let a = rng() * Math.PI;
  for (let i = 0; i < 8 && clash(a); i++) a = rng() * Math.PI;
  return a;
}

export function makeEnemy(kind, x, y, scale = 1) {
  const c = CFG.creatures[kind];
  const e = {
    kind,
    boss: !!c.boss,
    x, y,
    vx: 0, vy: 0,
    hp: c.hp * scale,
    maxHp: c.hp * scale,
    speed: c.speed,
    dmg: c.dmg,
    radius: c.radius,
    color: c.color,
    xp: c.xp,
    hitFlash: 0,
    burnT: 0,      // Scorch (b57): seconds of burn left (the game ticks it)
    contactCd: 0,  // cooldown before this enemy can hurt the player again
    kbx: 0, kby: 0, // knockback velocity (from dashing through)
    t: rand(0, 6),  // personal clock for wobble/animation
    angle: 0,       // facing, for rendering
    seed: rand(0, TAU),
    // windup clock (the spitter's lunge tell) / boss
    fireCd: rand(0.5, 1.5),
    state: c.boss ? 'enter' : 'chase',
    stateT: c.boss ? rand(2, 3) : 0, // let the Warden's entrance telegraph play
    charge: 0,
  };
  return e;
}

export function updateEnemy(e, game, dt) {
  e.t += dt;
  // b59.31 Trickster's Bargain (deep): the world runs on half a soul —
  // every creature that exists (or is spawned) while the bargain is held
  // gets halved HP, once. The pick itself halves the living field.
  if (game.player.stats.bargain && !e.bargained) {
    e.maxHp = Math.ceil(e.maxHp * 0.5);
    e.hp = Math.min(e.hp, Math.ceil(e.hp * 0.5));
    e.bargained = true;
  }
  // knockback (from dashing through) — a fast decaying lunge
  if (e.kbx || e.kby) {
    e.x += e.kbx * dt;
    e.y += e.kby * dt;
    const decay = Math.pow(0.008, dt);
    e.kbx *= decay; e.kby *= decay;
    if (Math.abs(e.kbx) < 2 && Math.abs(e.kby) < 2) { e.kbx = 0; e.kby = 0; }
  }
  if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt * 5);
  if (e.contactCd > 0) e.contactCd -= dt;
  // b59.28 (FE act): the deep's motes CONDENSE out of a shimmer — the fade
  // clock is the tell (render reads e.fadeT; a mote at 0.6s is 15% visible,
  // a mote at 0 is solid).
  if (e.fadeT > 0) e.fadeT = Math.max(0, e.fadeT - dt);
  // b59.162: the Warden's anti-stun window (CFG.warden.stunImmunity, 5s)
  // ticks here — BEFORE the stun return, so the full window is owed even
  // while the body is pinned.
  if (e.stunCdT > 0) e.stunCdT = Math.max(0, e.stunCdT - dt);
  // b59.31 Executioner/Stun apex: a crit pins the creature in place (its
  // knockback lunge still decays; its AI simply doesn't run).
  if (e.stunT > 0) { e.stunT -= dt; return; }

  // b59.136 (player, device: "Don't like gravity well mutation, remove"):
  // the corpse well is gone — no ambient slow left to compute here.
  let speedMul = 1;
  // b59.31 Seismic Dash: the shockwave's timed slow field (the Warden doesn't
  // care either); markT is the Tremor apex's "takes +10% from you" clock.
  if (!e.boss && e.slowT > 0) { e.slowT -= dt; speedMul = Math.min(speedMul, 1 - e.slowF); }
  // b59.44 Presence/Haze apex: the field drags the swarm it holds. The
  // Warden runs its own movement (updateWarden) and is not slowed — the
  // deck's slow convention (Gravity Well and Seismic both exclude the
  // boss). Read from both bodies.
  if (!e.boss && game.player.stats.presence > 0 && game.apexChosen.presence === 'haze') {
    const p0 = game.player;
    const pr = CFG.presence.radius + (game.apexChosen.presence === 'halo' ? CFG.presence.halo - CFG.presence.radius : 0);
    const rr = (pr + e.radius) ** 2;
    let inR = (e.x - p0.x) ** 2 + (e.y - p0.y) ** 2 <= rr;
    const ec0 = p0.echo;
    if (!inR && ec0 && ec0.alive) inR = (e.x - ec0.x) ** 2 + (e.y - ec0.y) ** 2 <= rr;
    if (inR) speedMul = Math.min(speedMul, 1 - CFG.presence.hazeSlow);
  }
  if ((e.markT || 0) > 0) { e.markT -= dt; if (e.markT <= 0) e.tremorN = 0; }
  // b59.145 Friend/Marksman: the friend's spotlight clock (his shots brand
  // the target; the +20% is read centrally in game.damageEnemy).
  if ((e.mmT || 0) > 0) e.mmT -= dt;
  // b59.145 Moons/Lunar Pull: inside the ring of moons the swarm crawls at
  // half pace (a continuous field, read like Haze). The Warden gets its own
  // slower version in updateWarden: base walk only, its dashing verbs keep.
  if (!e.boss && game.player.stats.moons > 0 && game.apexChosen.moons === 'lunarpull') {
    const p0 = game.player;
    const mr = CFG.moons.radius + e.radius;
    if ((e.x - p0.x) ** 2 + (e.y - p0.y) ** 2 <= mr * mr) speedMul = Math.min(speedMul, 0.5);
  }

  const p = game.player;
  // b59.145 Friend/Taunt Cry: while the shout runs, the creature faces the
  // friend — his body is the target, and a shattered friend ends the shout.
  const tp = tauntTarget(game) || p;
  const ang = angleTo(e.x, e.y, tp.x, tp.y);
  e.angle = ang;

  // R48: the lost-sight drift is gone with the dim — every enemy, in every
  // state of the light, chases what it can see, which is you (or, for the
  // 10s of a shout, your friend).

  switch (e.kind) {
    case 'mote':
    case 'husk':
      moveToward(e, tp, e.speed * speedMul, dt);
      break;
    case 'dart': {
      // fast + slightly weaving
      const wob = Math.sin(e.t * 6 + e.seed) * 0.6;
      const a = ang + wob;
      e.x += Math.cos(a) * e.speed * speedMul * dt;
      e.y += Math.sin(a) * e.speed * speedMul * dt;
      break;
    }
    case 'spitter': {
      const d = dist(e.x, e.y, tp.x, tp.y);
      const want = 250;
      if (e.state === 'lunge') {
        // b59.23 (FE): basic enemies are contact-only — projectiles are
        // reserved for the player and the Warden. The windup (fireCd + the
        // mouth-glow tell, unchanged) ends in a LUNGE instead of a shot:
        // locked direction at the pounce, a burst PAST the player's spot
        // (overshoot), then a dead stop. The Warden charge tutorial at
        // swarm scale — dodge the line, the mouth that glowed is coming
        // through where you were.
        e.x += Math.cos(e.charge) * e.lungeSpd * dt;
        e.y += Math.sin(e.charge) * e.lungeSpd * dt;
        e.lungeTravel += e.lungeSpd * dt;
        if (e.lungeTravel >= e.lungeDist) {
          e.state = 'stall'; e.stateT = 0.35;
          e.fireCd = 1.8; // the mouth dims; the cycle restarts
        }
      } else if (e.state === 'stall') {
        e.stateT -= dt;
        if (e.stateT <= 0) e.state = 'chase'; // resume spacing
      } else {
        let a = ang;
        if (d < want - 30) a = ang + Math.PI;      // too close, back off
        else if (d > want + 40) a = ang;            // far, approach
        else a = ang + Math.PI / 2 * Math.sign(Math.sin(e.t * 2 + e.seed)); // strafe
        moveToward(e, tp, e.speed * speedMul, dt, a);
        e.fireCd -= dt;
        if (e.fireCd <= 0 && d < 520) {
          e.state = 'lunge'; e.stateT = 0;
          e.charge = ang;                     // aim locked at the pounce
          e.lungeDist = Math.min(d + 120, 640); // overshoot the player's spot
          e.lungeTravel = 0;
          // 3.2× the spitter's own speed (~280 px/s base) — a clear burst,
          // well under the Warden's 520 charge: the boss stays the fastest
          // thing in the room.
          e.lungeSpd = e.speed * 3.2;
        }
      }
      break;
    }
    case 'warden':
      updateWarden(e, game, dt, ang);
      break;
  }
}

// b59.145 Friend/Taunt Cry: the shout's master clock lives on the friend
// body (k.tauntT, armed by game.updateCompanions). While it runs, every
// body that aims at the player aims at him instead: the swarm's chase, the
// Warden's walk, and the Warden's aim-lock verbs ("where you are" reads
// "where he is"). He shatters and the shout dies with him.
function tauntTarget(game) {
  if (game.apexChosen.friend !== 'taunt') return null;
  const k = game.player.kin;
  return (k && k.alive && (k.tauntT || 0) > 0) ? k : null;
}

function moveToward(e, p, speed, dt, aOverride) {
  const a = aOverride !== undefined ? aOverride : angleTo(e.x, e.y, p.x, p.y);
  e.x += Math.cos(a) * speed * dt;
  e.y += Math.sin(a) * speed * dt;
}

// b59.37 (player: "tune the time between attacks"): the inter-verb rest,
// read from CFG.warden.rest so the difficulty dial is ONE knob (× the
// phase tempo, which still tightens the fight as the Warden shifts).
// The old scattered 1.4/1.5/1.6/1.8/2.0 taste ranges were unified here —
// the designed specials keep their own numbers (the overclock's 0.6
// "the frenzy opens hot", the entrance beat, the defensive fallback).
export function restInterval(tempo, restMul = 1) {
  const rs = CFG.warden.rest;
  return rand(rs.min, rs.max) * tempo * restMul; // b59.164: the d10-20 pressure ramp (e.restMul, set at spawn)
}

// ---------------------------------------------------------------------------
// Warden theme acts (R59.20, FE): the world's per-phase behaviours.
// A world CLAIMS an act in its tune — `acts: { <minPhase>: { verb, twist? } }`
// — and the mechanics live in CFG.warden.acts. `verb` alone = a NEW named
// verb (its own state, joined to the roll's pool at its phase);
// `verb + twist` = a phase twist ON a shared verb (a modifier inside that
// verb's state). Keys are MINIMUM phases — 0 never appears: a new move is
// never part of the phase-0 read (the learnability contract, FE b59.15).
// ---------------------------------------------------------------------------
export function wardenActs(game) {
  // b59.38: neon lives in `neonEnv`, not `worlds` — fall back to it (like
  // wardenVerbPool does) so the neon Warden owns THE BODY UNRAVELS.
  const tw = CFG.themes.worlds[game.theme] || CFG.themes.neonEnv || {};
  return (tw.tune && tw.tune.acts) || {};
}
export function actAvailable(game, e, verb, twist) {
  const acts = wardenActs(game);
  const ph = e.phase || 0;
  for (const key in acts) {
    const a = acts[key];
    if (a && a.verb === verb && (twist ? a.twist === twist : !a.twist) && ph >= +key) return true;
  }
  return false;
}

// b59.37: the Warden's verb pool, one place — the archetype's base
// weights, the world's acts at their phase, the base pool's moving-zone
// verbs by their phase LOCK, and the cooldown filter. Exported pure so
// the smoke pins the difficulty dials (what the pool owns at each phase,
// what's cooling, the empty-pool guard) without driving the random roll.
export function wardenVerbPool(game, e, applyCds = true) {
  const tw = CFG.themes.worlds[game.theme] || CFG.themes.neonEnv;
  const acc = (tw && tw.tune && tw.tune.verbs) || {};
  const ph = e.phase || 0;
  // b59.81 (player: "go through the other abilities and fix them for the
  // new system"): EVERY world-invariant verb joins the pool the same way —
  // one minPhase dial (0-based) in CFG.warden.acts. The base trio's dials
  // are 0 (every Warden, from full HP — the learnable read made
  // explicit; behavior is byte-identical to the old hardcoded trio).
  // Their WEIGHTS still step down the archetype ladder below: the dial
  // gates WHEN, the archetype sets HOW OFTEN. (The A3 phase ghost is
  // still gone, b59.67: A3 runs the A2 pool; its escalation stays the
  // phase spine + the depth scaling. Shock left the depth pools in
  // b59.79/b59.80 — it wears its own dial, 3.)
  const base = e.arch >= 3
    ? { charge: 0.25, radial: 0.20, summon: 0.20 }
    : e.arch === 2
      ? { charge: 0.30, radial: 0.25, summon: 0.25 }
      : { charge: 0.40, radial: 0.30, summon: 0.30 };
  const W = {};
  for (const v in base) if (ph >= CFG.warden.acts[v].minPhase) W[v] = base[v];
  const acts = wardenActs(game);
  for (const key in acts) {
    const a = acts[key];
    if (a && !a.twist && (e.phase || 0) >= +key && W[a.verb] === undefined && CFG.warden.acts[a.verb]) {
      W[a.verb] = CFG.warden.acts[a.verb].weight;
    }
  }
  // b59.37 (player: "some moves should be locked until certain phases"):
  // the phase spine is the unlock ladder — a new move is never part of
  // the phase-0 read (the b59.15 learnability contract, held in full),
  // and each zone verb joins exactly on its phase shift.
  if (ph >= CFG.warden.acts.sweep.minPhase) W.sweep = CFG.warden.acts.sweep.weight;
  if (ph >= CFG.warden.acts.field.minPhase) W.field = CFG.warden.acts.field.weight;
  if (ph >= CFG.warden.acts.echo.minPhase) W.echo = CFG.warden.acts.echo.weight;
  // b59.41 (device: the kiting-range complaint) — the room-verbs join the
  // same way: seam + pursuit at the phase-1 shift. (b59.82: the heart is
  // CUT — it was a second "ring crosses the room" beside the shockwave,
  // and the endgame keeps one wave.) Phase 0 stays the learnable read
  // (the b59.15 contract, held in full).
  if (ph >= CFG.warden.acts.seam.minPhase) W.seam = CFG.warden.acts.seam.weight;
  if (ph >= CFG.warden.acts.pursuit.minPhase) W.pursuit = CFG.warden.acts.pursuit.weight;
  // b59.80 (player: "just one number per ability that decides when
  // it's done"): the shockwave rides the SAME single-dial grammar as
  // every other phase-locked verb — minPhase, 0-based. 3 = the 4th
  // phase: only a 4-band Warden (d10+) ever reaches it (at 1/4 HP);
  // d1-9 max out at phase 2 or below and never earn it. (Replaces
  // b59.79's "last band of a 3+ band Warden" special case — same
  // idea, one number, and d7-9 lose it.)
  if (ph >= CFG.warden.acts.shock.minPhase) W.shock = CFG.warden.acts.shock.weight;
  // b59.37 (player: "tune the ... cooldowns"): a verb that just fired
  // sits out the pool for its cooldown — the Warden cannot repeat
  // itself. If the WHOLE pool is cooling (a fast desperate phase), the
  // guard clears the cds and rolls the full pool: a boss that freezes on
  // an empty pool reads as a bug; a fresh rotation doesn't.
  if (applyCds && e.cds) {
    const W2 = {};
    for (const k in W) {
      if (e.cds[k] > 0) continue;
      // b59.129 (player): an in-flight fork is its own cooldown — the 8s
      // starts when it DESPAWNS, not at the cast, so while the steel is on
      // the table the fork sits out the pool by its own presence.
      if (k === 'fork' && e.forkA) continue;
      W2[k] = W[k];
    }
    let s = 0;
    for (const k in W2) s += W2[k] * (acc[k] || 1);
    if (s > 0) return W2;
    e.cds = {};
    // the desperate clear (whole pool cooling) still can't re-roll an
    // in-flight fork — the steel is already on the table.
    if (e.forkA && W.fork !== undefined) { const W3 = { ...W }; delete W3.fork; return W3; }
  }
  return W;
}

// b59.38 (player): the Warden's SIGNATURE for the current phase - the
// highest-cooldown verb it's allowed to use (cooldowns aside: a cooling
// signature is still the signature, just not ready). b59.131 (player:
// "wardens always pick the attack with the cooldown — select a random
// one but weight proportionally to cooldown"): the chase roll no longer
// takes it as a guarantee — it weights EVERY off-cooldown verb by its
// own cooldown, so the signature is simply the HEAVIEST weight (the
// fight's heartbeat by probability, not by rule). Exported pure so the
// smoke pins the heartbeat per world and per phase.
export function wardenSignature(game, e) {
  const full = wardenVerbPool(game, e, false);
  let sig = null, sigCd = 0;
  for (const k in full) {
    const cd = CFG.warden.cooldowns[k] || 3.5;
    if (cd > sigCd) { sigCd = cd; sig = k; }
  }
  return sig;
}

// --- Warden boss: telegraphed, readable patterns --------------------------
// R48: the BLIND WARDEN is gone with the dim. The old "hunts by light" state
// (orbit the last-sighted spot, spore the orbit centre, the swallow-blend,
// the search trickle) was the source of the player's "weird Warden / nova
// from a separate spot" reports — a whole hidden sub-fight a first-time
// player could never see. The Warden now sees you in every state of the
// light and runs the same chase/verb state machine, always.
function updateWarden(e, game, dt, ang) {
  e.stateT -= dt;
  // b59.37 (player: "tune the ... cooldowns for the different attack
  // types"): the verb cooldowns tick down every frame — after a verb
  // fires it sits out the roll's pool for its cooldown.
  if (e.cds) for (const k in e.cds) { e.cds[k] -= dt; if (e.cds[k] <= 0) delete e.cds[k]; }
  // b59.116 (player: "wardens feel a bit too easy"): THE ENRAGE — the
  // fight clock runs while the Warden lives; past CFG.warden.enrage.at
  // seconds it stops holding back: the inter-verb rest tightens (restMul,
  // folded into `tempo` below) and — b59.123 (player: "the wardens attack
  // should increase by the same amount to mirror the players attack being
  // increased") — THE MUTUAL BREAKDOWN: the flat ×1.5 damage step (dmgMul,
  // retired) is gone. Past the mark the Warden's damage CLIMBS on the same
  // curve as the damage it takes (1 + breakPer10 per 10s over, capped at
  // breakCap): a dragging fight is a deathmatch — both sides escalate
  // together, so the fight converges from both ends. The white-hot body
  // shift (render) + the voice are the cue; the sim just steps the dials.
  // b59.124 (player, device: "I saw it going white out i didnt really
  // notice what the effect was doing"): the ramp starts at ×1.0, so the
  // white-out promised an escalation you couldn't feel. THE TEMPO SURGE
  // (player-chosen option A): on the mark the Warden ALSO chases at
  // speedMul × (the `far` leash line below) and the rest tightens to the
  // new restMul (0.45) — "it goes all-in RIGHT NOW" is visible on frame
  // one, and the damage mirror rides underneath as the slow burn.
  e.fightT = (e.fightT || 0) + dt;
  if (!e.enraged && e.fightT >= CFG.warden.enrage.at) {
    e.enraged = true;
    e.enrageMul = 1; // the mirror starts at ×1.0 on the mark (no step)
    game.audio.play('enrage');
  }
  if (e.enraged) {
    const over = Math.max(0, e.fightT - CFG.warden.enrage.at);
    const mul = Math.min(CFG.warden.enrage.breakCap, 1 + CFG.warden.enrage.breakPer10 * (over / 10));
    // ratio step: keeps e.dmg = baseDmg × tier.dmg × enrageMul exact
    // (telescopes across frames, phase rescales recompute off the same base)
    if (mul !== (e.enrageMul || 1)) e.dmg *= mul / (e.enrageMul || 1);
    e.enrageMul = mul;
  }
  // b59.117: the phase pulse — the shift's body-local white-hot beat
  // (0.6s). Replaces the retired screen flash + glitch voice (the device
  // read them as player damage). FE b59.117: the threshold hit lands
  // hitFlash=1 on the SAME frame — two white flares cresting together read
  // as "I took a hit", not "it shifted". The 0.2s delay holds the pulse
  // through the hit-flash fade so the flare crests during the Warden's
  // visible breath (the inhale), not the impact.
  if (e.phasePulse > 0) {
    if (e.phasePulseDelay > 0) e.phasePulseDelay = Math.max(0, e.phasePulseDelay - dt);
    else e.phasePulse = Math.max(0, e.phasePulse - dt / 0.6);
  }
  // b59.84: the radial's PENDING RINGS — the Warden keeps chasing while the
  // volley runs, and each ring fires from WHEREVER IT IS when it comes due
  // (a standing boss would be a sitting duck). Rotated half a shot-gap from
  // the last ring, so the combined pattern stays even while the spin reads.
  if (e.ringLeft > 0) {
    e.ringT -= dt;
    if (e.ringT <= 0) {
      const n = CFG.warden.radialShots;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + e.ringRot;
        spawnEProj(game, e.x, e.y, a, { speed: 150, dmg: e.dmg, radius: 7, life: e.ringLife, color: '#ff8a8a', boss: true });
      }
      game.audio.play('boss');
      game.addShake(8);
      e.ringLeft--; e.ringT += CFG.warden.radialRingGap; e.ringRot += Math.PI / n;
    }
  }
  const p = game.player;
  // b59.145 Friend/Taunt Cry: the shout turns the Warden's aim-lock grammar
  // on the friend — every verb that locks "where you are" locks "where he
  // is" for the 10s it runs (the chase, the stomp, the meteor, the hunters'
  // flight, the cloak's ambush: the whole grammar, one rule).
  const wtp = tauntTarget(game) || p;
  const wtx = wtp.x, wty = wtp.y;
  // b59.145 Moons/Lunar Pull: the ring slows the Warden's WALK — the
  // base-chase speed only. Its dashing and charging verbs keep their own
  // pace (the moat feeds on the chase, never on the lunge).
  const wMoonSlow = (game.apexChosen.moons === 'lunarpull' && p.stats.moons > 0 &&
    (e.x - p.x) ** 2 + (e.y - p.y) ** 2 <= (CFG.moons.radius + e.radius) ** 2) ? 0.5 : 1;
  // b59.38: the world signatures' POOLS — the ember's molten sun-set pool,
  // the inkwell's spreading bleed. Warden-owned floor zones that BURN ON
  // CONTACT (a tick every `z.tick` while the player stands in them, gated
  // by the game's i-frames so a lingerer eats a cadence, not a shred).
  // They outlive the verb (like the foundry's cracks) — the floor is the
  // aftermath, and the fight moves on around it.
  if (e.pools) {
    for (const z of e.pools) {
      z.life -= dt;
      if (z.growT > 0) { z.growT -= dt; z.r = z.r0 + (z.growTo - z.r0) * (1 - Math.max(0, z.growT) / z.growT0); }
      if (z.tickT > 0) z.tickT -= dt;
      // b59.156: the floor burns BOTH bodies that stand in it — the tick
      // fires when the player OR the friend is in the pool (each on its own
      // i-frames + dash), so a friend lingering in the molten sun-set pays
      // the same cadence you do.
      if (z.life > 0 && z.tickT <= 0 && !p.dashActive) {
        const pIn = p.invuln <= 0 && Math.hypot(p.x - z.x, p.y - z.y) < z.r + p.radius * 0.6;
        const k = p.kin;
        const kIn = !!(k && k.alive && k.invuln <= 0 && Math.hypot(k.x - z.x, k.y - z.y) < z.r + k.radius * 0.6);
        if (pIn || kIn) {
          z.tickT = z.tick;
          if (pIn) game.threatHit(z.x, z.y, e.dmg * z.dmgMul, null, true, z.cause);
          if (kIn) game.damageKin(e.dmg * z.dmgMul, null);
        }
      }
    }
    e.pools = e.pools.filter(z => z.life > 0);
    if (!e.pools.length) e.pools = null;
  }
  // R59.19: the PHASE SPINE — the current phase's tempo multiplies every
  // "back to chase" interval (phase 0 = 1.0 = the pre-b59.19 values), and
  // restT (the post-shift breath, set by game.damageEnemy on a phase
  // crossing) halves its movement for the beat — the fight exhales, then
  // hunts harder.
  if (e.restT > 0) e.restT -= dt;
  const tiers = CFG.warden.phases.tiers;
  const tier = tiers[Math.min(e.phase || 0, tiers.length - 1)];
  // b59.28 (FE act): the OVERCLOCK's frenzy rides the same tempo lever the
  // phase spine uses — every "back to chase" interval below inherits the
  // 0.65× clock while e.frenzyT lives (one place, every verb).
  // b59.116: the enrage tightens the rest (× restMul) — the clock that
  // keeps a tanky bar from being kited forever.
  const tempo = (tier ? tier.tempo : 1) * (e.frenzyT > 0 ? CFG.warden.acts.overclock.tempoMul : 1) * (e.enraged ? CFG.warden.enrage.restMul : 1);
  const rest = e.restT > 0 ? 0.5 : 1;
  if (e.frenzyT > 0) {
    e.frenzyT -= dt;
    if (e.frenzyT <= 0 && e.state === 'chase') {
      // the burnout: the Core COOLS — a 1.2s drift at 0.5× (the
      // pressure/release hinge, worn by the boss, free shots land).
      // (Mid-verb expiry simply ends the frenzy — the verb finishes,
      // the next chase interval is the rest.)
      e.state = 'ocCooldown';
      e.stateT = CFG.warden.acts.overclock.cooldown;
    }
  }

  // b59.129 (player): THE FORK in flight — it crosses the arena on its
  // OWN clock, independent of the Warden's state (the boss attacks on
  // while the steel crosses). One tine hit per crossing — the bite is the
  // DRAWN hazard (the head = fk.lead ± fk.half ahead of the body centre;
  // the render reads the same two numbers, b59.114's 1:1 held).
  // b59.179 (device: "it despawns if it bumps into the warden, it should
  // only be a hazard for the player"): the three-shot stop is GONE — on a
  // Split-fan build the player's own bullets, all converging on the
  // Warden, were killing it mid-crossing and it read as a collision. The
  // fork is a pure player-side hazard that ALWAYS completes the
  // rim-to-rim crossing (the counter: the dash's i-frames, walking off
  // the lane). The despawn arms the 8s heartbeat (the cooldown runs from
  // the despawn — player call).
  if (e.forkA) {
    const fk = CFG.warden.acts.fork;
    const f = e.forkA;
    e.forkT += fk.speed * dt;
    const tt = Math.max(0, Math.min(f.len, e.forkT));
    e.forkX = f.x0 + f.dx * tt; e.forkY = f.y0 + f.dy * tt;
    const hx = e.forkX + f.dx * fk.lead, hy = e.forkY + f.dy * fk.lead;
    if (!e.forkHit && p.invuln <= 0 && !p.dashActive &&
        Math.hypot(p.x - hx, p.y - hy) < fk.half + p.radius) {
      e.forkHit = true;
      game.threatHit(hx, hy, e.dmg * fk.dmgMul, null, true, 'fork');
    }
    game.kinDisc(hx, hy, fk.half, e.dmg * fk.dmgMul, null); // b59.156: the fork's head reaches the friend on his own radius
    if (e.forkT >= f.len) {
      // b59.176 (player, device: "still drawing black line after"): the
      // crumb-scraped groove is CUT — the crossing leaves nothing behind.
      game.audio.play('forkClatter');
      game.addShake(6);
      e.forkA = null; e.forkX = 0; e.forkY = 0;
      e.cds = e.cds || {};
      e.cds.fork = CFG.warden.cooldowns.fork;
    }
  }

  if (e.state === 'enter') {
    moveToward(e, wtp, e.speed * rest * wMoonSlow, dt);
    if (dist(e.x, e.y, wtp.x, wtp.y) < 360 || e.stateT < 0) { e.state = 'chase'; e.stateT = restInterval(tempo, e.restMul); }
    return;
  }

  if (e.state === 'chase') {
    // Hunt: if the player runs out of aim range the Warden out-sprints them and
    // pulls the fight back — the arena (and auto-fire) never goes silently quiet.
    const aimR = CFG.weapon.aimRange;
    const far = (e.x - p.x) ** 2 + (e.y - p.y) ** 2 > aimR * aimR;
    // Note: this is a PRESENCE leash, not a catch. Beyond aimRange the Warden
    // out-sprints (2.8x) but drops to 1x the moment the gap re-enters aimRange,
    // so a bright kiter stalls it in a ~900-1100px band rather than being caught.
    // Kiting is still self-defeating (R48): no kills -> no glow -> no BRIGHT.
    // b59.28: the overclocked Core HUNTS at 1.5× while the frenzy lives.
    // b59.124: the enrage TEMPO SURGE — an enraged Warden chases at
    // speedMul × (×1.15): the white-out is felt in the hunt, not just
    // painted on the body. (The `far` 2.8× leash and the overclock
    // frenzy both stack on top — the leash is a PRESENCE rule, not a
    // speed cap.)
    moveToward(e, wtp, e.speed * (far ? 2.8 : 1) * rest * (e.frenzyT > 0 ? CFG.warden.acts.overclock.speedMul : 1) * (e.enraged ? CFG.warden.enrage.speedMul : 1) * wMoonSlow, dt);
    if (e.stateT <= 0) {
      // Verb pool by archetype: A1 = the base Warden; A2 adds shockwave
      // (b59.67: the A3 phase ghost is retired — A3 runs the A2 pool).
      // R58.8 (FE variety pass: "the moveset is world-invariant
      // — one choreography in 20 bodies"): the base weights are the old
      // chains EXACTLY (A1 charge .40 / radial .30 / summon .30; A2 .30/.25/
      // .20/.25; A3 the same as A2), but each world's
      // tune.verbs multiplies the verbs its character
      // owns — the Tempest charges, the Open Water summons the shoal, the
      // Foundry slams, the peppermint spins — then the roll normalizes.
      // Same machine, twenty accents. b59.37: the pool is built in
      // wardenVerbPool (the phase locks + the cooldown filter live there).
      const tw = CFG.themes.worlds[game.theme] || CFG.themes.neonEnv;
      const acc = (tw && tw.tune && tw.tune.verbs) || {};
      const W = wardenVerbPool(game, e);
      // b59.131 (player: "currently wardens always pick the attack with
      // the cooldown. Suggest we add randomness: warden looks at all
      // attacks off cooldown, select a random one but weight
      // proportionally to cooldown"): ONE weighted roll over the WHOLE
      // off-cooldown pool, weight = the verb's OWN cooldown (× the world
      // accent). The signature is no longer a guaranteed lead — it is
      // simply the heaviest weight (longest cooldown): the heartbeat
      // still dominates the cadence by probability, and the fillers are
      // no longer filler by default.
      const wOf = (k) => (CFG.warden.cooldowns[k] || 3.5) * (acc[k] || 1);
      let sum = 0;
      for (const k in W) sum += wOf(k);
      let r = Math.random() * sum;
      for (const k in W) {
        r -= wOf(k);
        if (r > 0) continue;
        // b59.37: the verb sits out the pool for its cooldown — the
        // Warden cannot repeat itself (the rhythm dial, per attack type).
        e.cds = e.cds || {};
        e.cds[k] = CFG.warden.cooldowns[k] || 3.5;
        // b59.129 (player): the fork's cooldown starts when the fork
        // DESPAWNS, not at the cast — while it's in flight the fork sits
        // out the pool by its own presence (the e.forkA guard in
        // wardenVerbPool); the 8s is armed on the despawn (flight block).
        if (k === 'fork') delete e.cds[k];
        // b59.139 (device: "just not start the moves cooldown till it
        // stops"): the well's 9s arms when the pull STOPS (the collapse
        // end, below) — the verb's 4.3s shouldn't burn the cooldown
        // while the star is up. Same grammar as the fork: the verb's
        // in-flight state is the lock, the timer starts after.
        if (k === 'well') delete e.cds[k];
        if (k === 'charge') {
          // R59.20: the Spoon's ladle — set at the READ so the windup can
          // wear it (longer telegraph; the body widens when the charge starts).
          e.scoop = actAvailable(game, e, 'charge', 'scoop');
          // b59.28 (FE theme acts): the lunge twists are decided at the READ
          // too — ember's seam locks its ghost line at the lunge start,
          // the double resets its continuation, the thrust keeps the base
          // telegraph (a faster lunge, the same 0.7s tell).
          e.emberTrail = actAvailable(game, e, 'charge', 'embertrail');
          e.thrust = actAvailable(game, e, 'charge', 'thrust');
          e.double = actAvailable(game, e, 'charge', 'double');
          e.doubleUsed = false;
          e.state = 'telegraph';
          // b59.36 (device): the base read window moved to config (0.7 →
          // 0.55) — the Warden's tells are the threat's dial, tunable like
          // everything else. The Scoop keeps its own longer ladle.
          e.stateT = e.scoop ? CFG.warden.acts.scoop.telegraph : CFG.warden.chargeTelegraph;
        }
        else if (k === 'radial') { e.state = 'radial'; e.stateT = 0.2; }
        else if (k === 'shock') { e.state = 'shockwave'; e.stateT = CFG.warden.shockwave.telegraph; game.audio.play('shockwaveTelegraph'); }
        else if (k === 'summon') { e.state = 'summon'; e.stateT = 0.3; }
        else if (k === 'strike') {
          // R59.20: the Tempest CALLS THE WEATHER — a channel through the
          // player's LAST position at a random angle; the 0.8s windup is the
          // CROSS window. The first verb that rewards position history.
          e.state = 'strike'; e.stateT = CFG.warden.acts.strike.windup;
          e.strikeX = wtx; e.strikeY = wty; // b59.145: the shout re-aims the channel
          e.strikeAng = rand(0, TAU);
          game.audio.play('strikeTelegraph'); // b59.112: the strike's own voice (the sky charges) — the generic rumble said nothing about what was coming
        }
        else if (k === 'well') {
          // b59.25 (FE act): THE STAR FALLS — the red giant doesn't lunge,
          // it COLLAPSES. Swell (the tell) → hold (the room leans) →
          // collapse (the implosion, the snap-back breath). The pull
          // scales with e.wellAmt, so it ramps in over the tell.
          e.state = 'wellSwell';
          e.stateT = CFG.warden.acts.well.swell;
          e.wellAmt = 0;
          game.audio.play('shockwaveTelegraph'); // b59.67 (device: the well was the only signature with no voice). b59.115 (player): the voice is EMBELLISHMENT — the frame-1 cue is now VISUAL (the render holds the well's lead at the frame-1 floor from frame one; sound-off players never see the ramp-in)
        }
        else if (k === 'ball') {
          // b59.26 (FE act) → b59.67 (device redesign): THE SHARK
          // CIRCLES. The sardine ball + compression are gone — the
          // shark's BODY is the whole threat (standard contact on the
          // normal pass). The tell is two beats: the shark STANDS STILL
          // (ballStand) while the large red ring fades in at ringR
          // around the locked centre (render.js — the ring IS the lap
          // line), then the QUICK SWIM laps the ring (ballSwim). The
          // centre locks ONCE, at the tell, on where the player WAS —
          // it never re-centers (a ring that follows is a gotcha).
          const b = CFG.warden.acts.ball;
          e.state = 'ballStand';
          e.stateT = b.stand;
          e.ballX = wtx; e.ballY = wty; // the locked centre (the player's spot at the tell — or the friend's, mid-shout)
          e.loopAng0 = Math.atan2(e.y - wty, e.x - wtx); // the shark's angle about the centre
          e.loopT = 0;
          e.loopR0 = Math.max(60, Math.hypot(e.x - wtx, e.y - wty)); // ease from where the shark IS
          game.audio.play('shockwaveTelegraph'); // the tell is HEARD, not just stood at
        }
        else if (k === 'stomp') {
          // b59.27 (FE act): THE FOUNDRY SLAMS — the ring is the
          // DELIVERY, the crack is the VERB. The stomp point locks at
          // windup START on the player's position (the aim-lock grammar —
          // never at impact), and the angle re-rolls against every live
          // crack: no two live cracks run parallel, so the floor reads
          // as damage, never as a grid. The jag is generated once here
          // so the ghost line and the landed crack are the SAME tear.
          const s = CFG.warden.acts.stomp;
          e.state = 'stompLift';
          e.stateT = s.lift;
          e.stompX = wtx; e.stompY = wty; // locks at windup START — the aim-lock grammar, never at impact
          e.stompAng = stompAngle(game);   // no two live rails share a direction (both legs, b59.179)
          // b59.179: the tear is the L — leg B runs off leg A at a
          // right-ish angle (±17° jitter: a torn corner, not a scribed
          // square). Both legs 2× spawnRadius (rim-clipped in the draw),
          // generated ONCE here so the ghost and the landed crack are
          // the SAME rail.
          e.stompAng2 = e.stompAng + Math.PI / 2 + rand(-0.3, 0.3);
          e.stompJag = game.crackJag(0, 2 * game.spawnRadius);
          e.stompJag2 = game.crackJag(0, 2 * game.spawnRadius);
          game.audio.play('stompLift');
        }
        else if (k === 'meteor') {
          // b59.28 (FE act): THE PULSAR SHEDS ITS STARS — four marks lock on
          // the player's LAST position (mark 0 = the player, marks 1-3 a
          // ring about them — the strike's aim-lock grammar: the marks sit
          // where you WERE), staggered 0.25s. Each: a 0.9s tell, a 0.45s
          // fall, a small AoE where it lands.
          const mt = CFG.warden.acts.meteor;
          e.state = 'meteor';
          e.stateT = (mt.n - 1) * 0.25 + mt.tele + mt.fall + 0.3;
          e.meteorT = 0;
          e.meteorHitSnd = false;
          e.meteors = [];
          for (let i = 0; i < mt.n; i++) {
            let mx, my;
            if (i === 0) { mx = wtx; my = wty; }
            else {
              const a = (i / (mt.n - 1)) * TAU + rand(0, TAU);
              const rr = rand(mt.gap[0], mt.gap[1]);
              mx = wtx + Math.cos(a) * rr; my = wty + Math.sin(a) * rr;
            }
            e.meteors.push({ x: mx, y: my, t0: i * 0.25, falling: false, landed: false });
          }
          game.audio.play('shockwaveTelegraph');
        }
        else if (k === 'overclock') {
          // b59.28 (FE act): THE CORRUPT CORE OVERCLOCKs — a still white-hot
          // windup, a 3s frenzy (movement ×1.5, the verb clock ×0.65 — the
          // tempo rides `tempo` below), and a 1.2s vulnerable cool when it
          // burns out.
          const oc = CFG.warden.acts.overclock;
          e.state = 'ocWindup';
          e.stateT = oc.windup;
          game.audio.play('overclock'); // b59.114 (audit, FE): its OWN voice — the shared ground rumble LIES here (nothing touches the floor, yet "the ground is happening" played and sent the player hunting a red ring that never comes)
        }
        else if (k === 'spore') {
          // b59.28 (FE act): THE HERON DROPS THE BOG-SPORE — the windup
          // locks the aim (the blob targets where the player WAS, the
          // stomp's grammar), then a heavy slow lob. On landing: puff,
          // burst, two darts out of the mud.
          const sp = CFG.warden.acts.spore;
          e.state = 'sporeWind';
          e.stateT = sp.windup;
          e.sporeX = wtx; e.sporeY = wty; // locks at windup START — the aim-lock grammar
          game.audio.play('shockwaveTelegraph');
        }
        else if (k === 'aegis') {
          // b59.28 (FE act): THE GEODE RAISES THE FACET WARD — the facets
          // assemble (a still 0.6s tell), the ward holds 2.2s (damage taken
          // drops; a focused burst BREAKS it early), and the stored light
          // releases as a radial ring when it drops.
          const ae = CFG.warden.acts.aegis;
          e.state = 'aeWindup';
          e.stateT = ae.windup;
          game.audio.play('phase');
        }
        else if (k === 'sweep') {
          // b59.41 (player: "I don't like the slab — I would rather it just
          // appear under you and give you some time to move out"): THE CAVE
          // DROPS. A scorch disc materializes UNDER THE PLAYER'S FEET with a
          // pie-clock fuse (2.0s) — the answer is to walk out of it. From
          // phase 3 (the "desperate" tier) it drops several in quick
          // succession, each landing where you ARE at the moment — the cave
          // remembers, and you can only leave one at a time.
          const sw = CFG.warden.acts.sweep;
          const ac = game.arena ? { x: game.arena.x, y: game.arena.y, r: game.arena.r } : { x: e.x, y: e.y, r: 550 };
          const n = e.phase >= sw.nPhase ? sw.n : 1;
          e.drops = [];
          for (let i = 0; i < n; i++) {
            // b59.161: the chain discs (n > 1) run the longer chainFuse —
            // the wall has to be crossable (see the config note).
            e.drops.push({ x: wtx, y: wty, t: 0, live: false, done: false, popT: 0, hit: false, size: ac.r * sw.sizeMul, fuse: n > 1 ? sw.chainFuse : sw.fuse });
          }
          // b59.131: the standing-still fallback line of the chain —
          // Warden→player, locked at the cast (the chain walks PAST the
          // player, away from the Warden).
          const dl0 = Math.hypot(wtx - e.x, wty - e.y) || 1;
          e.dropDirX = (wtx - e.x) / dl0;
          e.dropDirY = (wty - e.y) / dl0;
          e.dropsSpawned = 0;
          e.dropT = 0; // the first lands immediately, under the feet
          e.state = 'sweepDrop';
          e.stateT = (n - 1) * sw.stagger + (n > 1 ? sw.chainFuse : sw.fuse) + sw.flash + 0.05;
          game.audio.play('shockwaveTelegraph');
        }
        else if (k === 'field') {
          // b59.37: THE CAVE SETS THE FLOOR — a 0.6s press, then the
          // zones come one at a time, 0.45s apart, each with the SAME
          // 1.0s pie fuse. b59.99: none spawn on the far side of the
          // arena. b59.162: the positions rolled HERE are only the
          // appear-order seeds — every zone RE-LOCKS at its own
          // appearance, around where the player IS then (the run-off-
          // the-press hole: a field locked at the press painted the
          // floor around where you USED to stand — device: "the field
          // often spawns nowhere me"). Fairness unchanged: a zone is
          // never on the floor before its own 1.0s countdown.
          const fd = CFG.warden.acts.field;
          const ac = game.arena ? { x: game.arena.x, y: game.arena.y, r: game.arena.r } : { x: e.x, y: e.y, r: 550 };
          const pts = [];
          for (let i = 0; i < fd.n; i++) {
            let x = wtx, y = wty, tries = 0;
            do {
              const a = rand(0, TAU), rr = Math.sqrt(Math.random()) * fd.maxSpawn;
              x = wtx + Math.cos(a) * rr; y = wty + Math.sin(a) * rr;
            } while (tries++ < 8 && game.arena && Math.hypot(x - ac.x, y - ac.y) > ac.r * 0.8);
            pts.push({ x, y });
          }
          pts.sort((a, b) => Math.hypot(a.x - wtx, a.y - wty) - Math.hypot(b.x - wtx, b.y - wty));
          e.fieldZones = pts.map((z, i) => ({ x: z.x, y: z.y, appear: fd.appear + i * fd.step, t: fd.fuse, shown: false, popped: false, popT: 0 }));
          e.fieldPopSnd = false;
          e.state = 'fieldSlam';
          e.stateT = fd.slam;
          game.audio.play('shockwaveTelegraph');
        }
        else if (k === 'echo') {
          // b59.37: THE CAVE REMEMBERS — a normal charge (a 0.7s tell,
          // the base lunge) that PLANTS its path: four zones stay on
          // the lunge line and pop staggered after it ends. Crossing
          // the line to dodge is fine; lingering on it is not.
          const ec = CFG.warden.acts.echo;
          e.echo = true;
          e.scoop = false; e.emberTrail = false; e.thrust = false; e.double = false; e.doubleUsed = false; // a clean base lunge
          e.state = 'telegraph';
          e.stateT = ec.telegraph;
        }
        // b59.41 (device: the kiting-range complaint) — the ROOM-VERBS.
        // Three moves that don't care where in the arena you stand.
        else if (k === 'seam') {
          // THE CAVE CUTS — a full-arena line locks at YOUR position,
          // perpendicular to the Warden→you axis: the cross is a run
          // TOWARD or AWAY from the Warden (the kiting axis itself).
          // Told 1.0s before the flash; the flash is 0.35s of light.
          const sm = CFG.warden.acts.seam;
          const ac = game.arena ? { x: game.arena.x, y: game.arena.y, r: game.arena.r } : { x: e.x, y: e.y, r: 550 };
          let dx = wtx - ac.x, dy = wty - ac.y;
          const dd = Math.hypot(dx, dy);
          if (dd < 1) { const a = rand(0, TAU); dx = Math.cos(a); dy = Math.sin(a); }
          else { dx /= dd; dy /= dd; }
          const px = -dy, py = dx; // unit perpendicular
          const L = ac.r * 1.2;
          e.seam = { x1: wtx - px * L, y1: wty - py * L, x2: wtx + px * L, y2: wty + py * L, w: sm.width, hit: false };
          e.state = 'seamMark';
          e.stateT = sm.mark;
          game.audio.play('shockwaveTelegraph');
        }
        else if (k === 'pursuit') {
          // THE CAVE SENDS HUNTERS — the homing orbs leave the Warden
          // on a short cast and chase you. Outrun them in a straight
          // line — but they turn, and the rim is a wall.
          const pu = CFG.warden.acts.pursuit;
          e.pursuitLeft = pu.n;
          e.pursuitT = 0.6; // the cast before the first hunter leaves
          e.state = 'pursuitSpawn';
          // b59.142: ONE STAGGER OF MARGIN past the last hunter's due
          // (pu.n, not pu.n−1). The zero-margin window let float drift
          // (inexact 1/60; stateT 1.3 vs pursuitT 0.6/0.35 — two
          // different subtraction histories) flip the state to chase one
          // frame early and silently drop the final hunter (the
          // test/pursuit.html capture; the deterministic smoke Y pin).
          // The Warden resumes the hunt a beat after the last orb leaves
          // — the hunters fly 6s, the next verb rests 1.1–1.9s: the beat
          // is invisible.
          e.stateT = 0.6 + pu.stagger * pu.n;
          game.audio.play('phase');
        }
        // b59.38: the twelve WORLD SIGNATURES — the world's named move
        // (each a different SHAPE, not a costume). The signature-lead
        // roll above takes the world's when it's back from cooldown.
        else if (k === 'unravel') {
          // THE BODY UNRAVELS — three light segments, three lines,
          // three darts. The phantom anchors lock at the tell (each
          // aims at where the player IS — the aim-lock grammar ×3).
          const un = CFG.warden.acts.unravel;
          e.state = 'unravel';
          e.stateT = un.tell;
          e.unravelT = 0;
          e.unravelPhants = [];
          for (let i = 0; i < 3; i++) {
            const oa = (i / 3) * TAU + rand(0, TAU);
            const px = e.x + Math.cos(oa) * 90, py = e.y + Math.sin(oa) * 90;
            e.unravelPhants.push({ x: px, y: py, ang: angleTo(px, py, wtx, wty), t: i * un.stagger, fired: false });
          }
          game.audio.play('shockwaveTelegraph');
        }
        else if (k === 'sunsets') {
          // THE SUN SETS — a normal lunge (the base read) whose
          // IMPACT POINT becomes the verb: a molten pool that stays.
          const su = CFG.warden.acts.sunsets;
          e.sunset = true;
          e.scoop = false; e.emberTrail = false; e.thrust = false; e.double = false; e.doubleUsed = false;
          e.state = 'telegraph';
          e.stateT = su.telegraph;
        }
        else if (k === 'stillness') {
          // THE STILLNESS — the room FREEZES: the swarm locks
          // (game.frozenT — the enemies' loop skips non-boss bodies)
          // and the floor turns to ICE (game.iceT — b59.53, player:
          // "make the floor slippery for a short time": the grip goes
          // for `ice` seconds, longer than the hold, so the lunge lands
          // on a rink), the Warden stands still in the quiet, then the
          // fast lunge. The calm is the setup.
          const st = CFG.warden.acts.stillness;
          game.frozenT = Math.max(game.frozenT || 0, st.hold);
          game.iceT = Math.max(game.iceT || 0, st.ice);
          e.state = 'stillness';
          e.stateT = st.hold;
          game.audio.play('phase');
        }
        else if (k === 'cloak') {
          // THE CLOAK — the Deep One vanishes (untargetable while
          // e.state === 'cloak' — the game.js shot/aim skips) and
          // reappears behind the player. The sting fires from the
          // new position.
          // b59.62 (device: "should indicate where the warden will
          // reappear") + b59.64 (device: "let it chase you a bit —
          // doesn't have to have a predetermined end point, just
          // telegraph it"): the reappearance mark is a LAGGING PURSUIT.
          // It starts where the Deep One vanished and chases the live
          // "150px behind the player" point (see the cloak state below),
          // telegraphed the whole time as the burrowing lure light
          // (render.js draws e.cloakX/Y + e.cloakTrail).
          const cl = CFG.warden.acts.cloak;
          e.state = 'cloak';
          e.stateT = cl.vanish + (cl.holdFreeze || 0); // b59.176: the chase + the 0.5s FROZEN read
          e.cloakX = e.x; e.cloakY = e.y; // the light starts where it vanished
          e.cloakTrail = [];
          game.audio.play('phase');
        }
        else if (k === 'bleed') {
          // THE BLEED — a heavy blot lands aim-locked on where the
          // player WAS (the stomp's grammar) and SLOWSLY SPREADS,
          // biting where it reaches.
          // b59.179 (device: "just appears without any pre-indication
          // where it will happen and immediately starts damaging"): the
          // 0.7s tell now INKS — a blot forms on the paper at the locked
          // point, the pool's own size (r0) and colours, so the pixel
          // carry the read from frame one (the audio was the whole tell
          // before — against the rules). The wobble is the blot's own
          // shape (aperiodic, the inkwell's form), seeded ONCE here so
          // the stain is stable across the tell.
          const bl = CFG.warden.acts.bleed;
          e.state = 'bleed';
          e.stateT = bl.tele;
          e.bleedX = wtx; e.bleedY = wty;
          e.bleedWob = [];
          for (let i = 0; i < 14; i++) e.bleedWob.push(1 + (Math.random() - 0.5) * 0.34);
          game.audio.play('shockwaveTelegraph');
        }
        else if (k === 'pinball') {
          // THE GUMDROP PINBALL — three balls leave the body and
          // ricochet off the arena walls for `dur` seconds, biting
          // on contact. They are bodies: they move and bounce.
          const pb = CFG.warden.acts.pinball;
          e.state = 'pinball';
          e.stateT = pb.dur;
          e.pinballs = [];
          for (let i = 0; i < pb.n; i++) {
            const a = rand(0, TAU);
            e.pinballs.push({ x: e.x, y: e.y, vx: Math.cos(a) * pb.speed, vy: Math.sin(a) * pb.speed });
          }
          game.audio.play('boss');
        }
        else if (k === 'nest') {
          // THE NEST — a marked spot sprouts for 0.8s (the garden's
          // grammar: nothing appears that you did not watch appear),
          // then the nest body is REAL and SHOOTABLE; it hatches
          // waves of bugs and withers after `hatches` (or earlier,
          // if the player breaks it — the counter is the tool).
          const ns = CFG.warden.acts.nest;
          e.state = 'nestTell';
          e.stateT = 0.8;
          const na = rand(0, TAU);
          e.nestX = wtx + Math.cos(na) * 180;
          e.nestY = wty + Math.sin(na) * 180;
          game.audio.play('shockwaveTelegraph');
        }
        else if (k === 'gaze') {
          // THE IDOL'S GAZE — the sentinel locks a line (0.7s,
          // aimed at where the player IS) and fires a bolt down it:
          // a hit roots the player in place (dashing breaks it).
          const gz = CFG.warden.acts.gaze;
          e.state = 'gazeLock';
          e.stateT = gz.lock;
          e.gazeAng = angleTo(e.x, e.y, wtx, wty);
          e.gazeX = wtx; e.gazeY = wty; // b59.46: the locked POINT (where the player was) — the marker is drawn here, and the line runs to it
          game.audio.play('shockwaveTelegraph');
        }
        else if (k === 'fork') {
          // b59.129 (player): THE FORK — the spoon calls in its cutlery
          // partner. No pre-telegraph (the steel is slow and visible: it
          // IS the tell): the Warden simply STOPS (the 0.5s read), the
          // fork surfaces at the rim on the kitchen side, and crosses the
          // WHOLE arena tines-first at 220px/s — slower than the walk
          // (290) — until it exits the far rim. The Warden attacks on
          // while it crosses (the flight block above); the 8s heartbeat
          // starts at the despawn.
          const fk = CFG.warden.acts.fork;
          e.state = 'forkCast';
          e.stateT = fk.cast;
          game.audio.play('forkTing');
        }
        else if (k === 'chalk') {
          // THE CHALK CIRCLE — one precise circle locks on your
          // position and SHRIKS; at its final radius it detonates
          // deadlier than anything else in the menu. 1.4s to clear
          // a 150px circle at 290 px/s: the math is generous.
          const ch = CFG.warden.acts.chalk;
          e.state = 'chalkMark';
          e.stateT = ch.mark;
          e.chalkX = wtx; e.chalkY = wty;
          e.chalkR = ch.r0;
          // b59.131 (player, device: "unremarkable, just looks like
          // another AoE"): the circle is SCRIBBLED, not drawn — two
          // hand-drawn passes around the lock, each with its own wobble,
          // precomputed ONCE here (the scrawl is stable across frames;
          // a smooth ring reads as "another AoE", a chalk scrawl reads
          // as chalk).
          e.chalkA0 = rand(0, TAU);
          e.chalkWob = []; e.chalkWob2 = [];
          for (let i = 0; i < 26; i++) {
            e.chalkWob.push(1 + rand(-1, 1) * 0.055);
            e.chalkWob2.push(1 + rand(-1, 1) * 0.055);
          }
          game.audio.play('shockwaveTelegraph');
        }
        else if (k === 'whip') {
          // THE TAIL WHIP — a 120° crescent around the Warden's
          // own body, aimed at where the player is, then swung
          // through 180°. A close-range arc: the tax for being
          // NEAR the boss (the only verb that punishes proximity).
          const wh = CFG.warden.acts.whip;
          e.state = 'whipWind';
          e.stateT = wh.windup;
          e.whipAng0 = angleTo(e.x, e.y, wtx, wty);
          e.whipHit = false;
          // b59.114 (audit, FE): the borrowed Foundry groan (stompLift) is GONE — the windup is silent: the crescent holds 0.4 alpha from frame one, so the visual carries the read; the swing gets the whip's own voice (whipSwing, below).
        }
        else if (k === 'carrier') {
          // THE CARRIER — mark the nearest swarm cell (it visibly
          // SWELLS — shoot it and the move fizzles); when the mark
          // runs out the cell bursts into a puff + six darts.
          const cr = CFG.warden.acts.carrier;
          let best = null, bd = 600 * 600;
          for (const c of game.enemies) {
            if (c.dead || c.boss) continue;
            const d = (c.x - e.x) ** 2 + (c.y - e.y) ** 2;
            if (d < bd) { bd = d; best = c; }
          }
          e.state = 'carrier';
          e.stateT = cr.mark;
          e.carrierCell = best;
          if (best) best.infect = cr.mark; // the swell (render reads it)
          game.audio.play('shockwaveTelegraph');
        }
        break;
      }
    }
    return;
  }

  if (e.state === 'telegraph') {
    // slow, wind up the charge
    if (e.stateT <= 0) {
      e.state = 'charge';
      // b59.28 (FE act): Vector Split's second pass re-runs the SAME locked
      // line — holdAng keeps the first lunge's angle (the ∞ continues); a
      // fresh charge re-aims at the player.
      e.charge = e.holdAng !== undefined ? e.holdAng : angleTo(e.x, e.y, wtx, wty);
      e.holdAng = undefined;
      // b59.28 (FE act): the sting is SHORT — same 0.7s read, 0.4s lunge.
      // b59.38: the STILLNESS' lunge is the 0.5s fast one (1.6× below).
      e.stateT = e.thrust ? CFG.warden.acts.thrust.dur
        : e.stillLunge ? CFG.warden.acts.stillness.dur : 0.55;
      e.trailX = e.x; e.trailY = e.y; // the ember seam's ghost line starts HERE (the lunge's origin)
      if (e.scoop) { // R59.20: the ladle WIDENS — body and hitbox grow together
        if (!e.radius0) e.radius0 = e.radius;
        e.radius = e.radius0 * CFG.warden.acts.scoop.radiusMul;
      }
    }
    return;
  }

  if (e.state === 'charge') {
    // b59.28 (FE acts): the lunge wears the world's cut — the scoop's slow
    // wide sweep, the stinger's fast short needle, the ember sun's rushing
    // charge (which leaves its path behind).
    const cs = e.scoop ? CFG.warden.acts.scoop.speedMul
      : e.thrust ? CFG.warden.acts.thrust.speedMul
      : e.emberTrail ? CFG.warden.acts.embertrail.speedMul
      : e.stillLunge ? CFG.warden.acts.stillness.speedMul
      : 1;
    e.x += Math.cos(e.charge) * CFG.warden.chargeSpeed * cs * dt;
    e.y += Math.sin(e.charge) * CFG.warden.chargeSpeed * cs * dt;
    if (chance(dt * 40)) spawnParticle(game, e.x, e.y, e.color, 2, 40, 0.5);
    if (e.stateT <= 0) {
      if (e.scoop && e.radius0) { e.radius = e.radius0; e.scoop = false; }
      // b59.37: THE CAVE REMEMBERS — the lunge PLANTS its path: four
      // zones stay on the line it just took (staggered from `first`),
      // and the fight hands the floor over to them.
      if (e.echo) {
        const ec = CFG.warden.acts.echo;
        e.echo = false;
        e.echoZones = [];
        for (let i = 0; i < ec.n; i++) {
          const u = (i + 1) / ec.n; // ¼, ½, ¾, the end of the line
          e.echoZones.push({
            x: e.trailX + (e.x - e.trailX) * u, y: e.trailY + (e.y - e.trailY) * u,
            t: ec.first + i * ec.step, popped: false, popT: 0,
          });
        }
        e.echoPopSnd = false;
        e.state = 'echoTrail';
        e.stateT = ec.first + (ec.n - 1) * ec.step + 0.3;
        return;
      }
      // b59.38: THE SUN SETS — the lunge ENDS in the verb: the impact
      // point becomes a molten pool that stays (a pool, not a seam —
      // it burns where the sun landed, 3.2s, the tick cadence gated
      // by the game's i-frames in the pools pass above).
      if (e.sunset) {
        const su = CFG.warden.acts.sunsets;
        e.sunset = false;
        e.pools = e.pools || [];
        e.pools.push({
          x: e.x, y: e.y, r: su.poolR, r0: su.poolR, growTo: su.poolR * su.growMul,
          growT: su.growDur, growT0: su.growDur, life: su.life, tick: su.tick, tickT: 0,
          dmgMul: su.dmgMul, cause: 'sunsets', kind: 'molten',
        }); // b59.158 (player): the pool GROWS from poolR to poolR×growMul (3×) over growDur (5s) — the pools pass lerps r over that clock, so it swells into a real expanding hazard, then sets
        game.audio.play('sunsetPool'); // b59.114 (audit, FE): the molten pool FORMS — a brief sizzling splat (the fight's exhale; the pool then ticks quietly)
      }
      // b59.28 (FE act): THE EMBER SUN RUSHES — the lunge line lands as a
      // molten seam (the crack system: the foundry's tear wearing the cave's
      // magma — dark gap, white-hot rim, the cooling hiss). The lunge was
      // the tell; the seam is the tax (it stays ~1.5 verb cycles, the foundry's
      // 8s is a plate, this is a seam).
      if (e.emberTrail) {
        const et = CFG.warden.acts.embertrail;
        const L = CFG.warden.chargeSpeed * et.speedMul * 0.55;
        const jag = [];
        let o = 0;
        for (let t = 0; t < L; t += 34) { o = clamp(o + (Math.random() - 0.5) * 14, -11, 11); jag.push({ t, o }); }
        jag.push({ t: L, o });
        game.addCrack(e.trailX, e.trailY, e.charge, jag, false, { life: et.life, cool: et.cool, band: et.band });
        e.emberTrail = false;
      }
      // b59.28 (FE act): Vector Split — the lunge HOLDS (0.35s white-hot,
      // the line locked), then re-runs the SAME line. One continuation per
      // charge: the ∞ has two strokes, not an endless one.
      if (e.double && !e.doubleUsed) {
        e.doubleUsed = true;
        e.holdAng = e.charge;
        e.state = 'telegraph';
        e.stateT = CFG.warden.acts.double.pause;
        return;
      }
      e.stillLunge = false;
      e.state = 'chase'; e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'radial') {
    // b59.28 (FE theme acts): the ring wears the world's cut — the Glacier's
    // slow ice ring (shards chill the floor where they die), the Nib's fat
    // splash, the Peppermint's two-arm spiral.
    if (actAvailable(game, e, 'radial', 'frost')) {
      const f = CFG.warden.acts.frost;
      for (let i = 0; i < f.n; i++) {
        const a = (i / f.n) * TAU;
        spawnEProj(game, e.x, e.y, a, { speed: f.speed, dmg: e.dmg, radius: f.radius, life: f.life, color: f.color, boss: true, frostShard: true });
      }
      game.audio.play('boss');
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
      return;
    }
    if (actAvailable(game, e, 'radial', 'splash')) {
      const sp = CFG.warden.acts.splash;
      for (let i = 0; i < sp.n; i++) {
        const a = (i / sp.n) * TAU;
        spawnEProj(game, e.x, e.y, a, { speed: sp.speed, dmg: e.dmg, radius: sp.radius, life: sp.life, color: sp.color, boss: true });
      }
      game.audio.play('boss');
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
      return;
    }
    if (actAvailable(game, e, 'radial', 'vortex')) {
      const v = CFG.warden.acts.vortex;
      e.state = 'candySpiral';
      e.stateT = v.dur;
      e.spiralAcc = 0;
      e.spiralAng = rand(0, TAU);
      game.audio.play('boss');
      return;
    }
    // burst ring of spores — b59.84: a VOLLEY that scales with phase.
    // Ring 1 fires NOW (phase 0 = the old single 18-shot burst,
    // byte-identical); the rest come due radialRingGap apart, each rotated
    // half a shot-gap (+10°), fired by the tick above from wherever the
    // Warden is then. Life grows radialLifePerPhase per phase (range
    // 480 → 660px): the desperate Warden's volley reaches across the room.
    {
      const ph = e.phase || 0;
      const n = CFG.warden.radialShots;
      const life = 3.2 + CFG.warden.radialLifePerPhase * ph;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        spawnEProj(game, e.x, e.y, a, { speed: 150, dmg: e.dmg, radius: 7, life, color: '#ff8a8a', boss: true });
      }
      e.ringLeft = CFG.warden.radialRingsPerPhase * ph;
      e.ringT = CFG.warden.radialRingGap;
      e.ringRot = Math.PI / n; // half a shot-gap: the next ring slips into this one's holes
      e.ringLife = life;
    }
    game.audio.play('boss');
    game.addShake(8);
    e.state = 'chase';
    e.stateT = restInterval(tempo, e.restMul);
    return;
  }

  if (e.state === 'candySpiral') {
    // b59.28 (FE act): THE PEPPERMINT SPINS — every `step` seconds a shot
    // leaves EACH arm and the spiral turns (spin). The swirl is the clock:
    // you kite the arms, not an instant. Volume ≈ the base ring (24 vs 18),
    // spread over a second so the read stays fair. The disc spins up while
    // it throws (render reads e.state).
    const v = CFG.warden.acts.vortex;
    e.spiralAcc += dt;
    let guard = 0;
    while (e.spiralAcc >= v.step && guard++ < 8) {
      e.spiralAcc -= v.step;
      e.spiralAng += v.spin;
      for (let arm = 0; arm < v.arms; arm++) {
        const a = e.spiralAng + (arm / v.arms) * TAU;
        spawnEProj(game, e.x, e.y, a, { speed: v.speed, dmg: e.dmg, radius: v.radius, life: 2.6, color: '#ff8a8a', boss: true });
      }
    }
    if (e.stateT <= 0) { e.state = 'chase'; e.stateT = restInterval(tempo, e.restMul); }
    return;
  }

  if (e.state === 'summon') {
    if (actAvailable(game, e, 'summon', 'statues')) {
      // R59.20 (FE): the temple CONSCRIPTS ITS OWN STATUES — the summon drops
      // two GIANT slow sentinels (husks at the world's scale) instead of the
      // mote ring. The arena fills with slow giants as the temple weakens.
      const st = CFG.warden.acts.statues;
      const hc = CFG.creatures.husk;
      for (let i = 0; i < st.n; i++) {
        if (game.enemies.length >= CFG.spawn.maxConcurrent) break; // the cap is the cap
        const a = (i / st.n) * TAU + rand(-0.5, 0.5);
        const rr = rand(90, 170);
        const s = makeEnemy('husk', e.x + Math.cos(a) * rr, e.y + Math.sin(a) * rr, swarmScale(game.depth)); // b59.165
        s.speed = hc.speed * game.depthScale.speed * st.speedMul; // ⅓ — the sentinel SHUFFLES
        s.dmg = hc.dmg * game.depthScale.dmg * st.dmgMul;
        s.radius = hc.radius * st.scale;                          // giant vs the mob
        s.hp = hc.hp * game.depthScale.hp * st.hpMul * st.scale;  // giant + the world's thickness
        s.maxHp = s.hp;
        s.kbx = Math.cos(a) * rand(40, 90); s.kby = Math.sin(a) * rand(40, 90); // a slow settle, not a clump
        game.enemies.push(s);
      }
      game.audio.play('boss');
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
      return;
    }
    if (actAvailable(game, e, 'summon', 'bloom')) {
      // b59.28 (FE act): THE HORNET CALLS THE BLOOM — the summon's ring
      // becomes SEED PODS: five marked spots sprout for 0.8s (the garden's
      // fairness grammar: nothing appears that you did not watch appear),
      // then the motes break ground exactly where they were seen growing.
      // The hornet HOLDS while the garden grows (0.3× — it does not hunt
      // its own seeds).
      const bl = CFG.warden.acts.bloom;
      e.state = 'bloomTell';
      e.stateT = bl.tell;
      e.bloomPts = [];
      const pp = game.player;
      for (let i = 0; i < bl.n; i++) {
        let bx, by, ox, oy;
        if (Math.random() < CFG.warden.summonAtPlayer) {
          const pa = rand(0, TAU), pr = rand(240, 340);
          bx = pp.x + Math.cos(pa) * pr; by = pp.y + Math.sin(pa) * pr;
          ox = Math.cos(pa); oy = Math.sin(pa);
        } else {
          const a = (i / bl.n) * TAU, rr = rand(50, 150);
          bx = e.x + Math.cos(a) * rr; by = e.y + Math.sin(a) * rr;
          ox = Math.cos(a); oy = Math.sin(a);
        }
        e.bloomPts.push({ x: bx, y: by, ox, oy });
      }
      return;
    }
    const n = CFG.warden.summon;
    const p = game.player;
    // b59.84 (player: "the summon does motes phase 0, but could do
    // different enemies at different levels"): the CALL CONVERTS by the
    // Warden's HP phase — motes → spitters → husks. One kind per batch:
    // the call's own silhouette changes (small blue → pink → big slow).
    // Fallback: a kind not yet unlocked by run-time (husk 90s / spitter
    // 140s — the ambient table) falls back to motes, so no silhouette
    // appears that ambient spawning hasn't introduced.
    const kinds = CFG.warden.summonPhaseKinds;
    let kind = kinds[Math.min(e.phase || 0, kinds.length - 1)] || 'mote';
    { const ck = CFG.creatures[kind]; if (ck && ck.unlock && game.time < ck.unlock) kind = 'mote'; }
    const base = CFG.creatures[kind].speed;
    for (let i = 0; i < n; i++) {
      if (game.enemies.length >= CFG.spawn.maxConcurrent) break; // the cap is the cap
      // b57 (device): (a) the near-player drops were an unfair ambush at 90-190px —
      // push them to a reactable 240-340px (you still can't fully hide); (b) every
      // summon gets a VARIED speed + an outward scatter, so the batch SPREADS
      // instead of all sharing one speed and riding behind the Warden as a clump.
      let ex, ey, ox, oy;
      if (Math.random() < CFG.warden.summonAtPlayer) {
        const pa = rand(0, TAU), pr = rand(240, 340);
        ex = p.x + Math.cos(pa) * pr; ey = p.y + Math.sin(pa) * pr;
        ox = Math.cos(pa); oy = Math.sin(pa); // scatter away from the player first
      } else {
        const a = (i / n) * TAU, rr = rand(50, 150); // wider ring (was a fixed 60)
        ex = e.x + Math.cos(a) * rr; ey = e.y + Math.sin(a) * rr;
        ox = Math.cos(a); oy = Math.sin(a); // scatter away from the Warden
      }
      const me = makeEnemy(kind, ex, ey, swarmScale(game.depth)); // b59.165
      me.speed = base * rand(0.55, 1.5);              // varied speed → they disperse (the kind's own base: husks stay slow)
      me.kbx = ox * rand(90, 210); me.kby = oy * rand(90, 210); // outward burst (decays)
      // b59.28 (FE acts): the deep's motes CONDENSE out of a shimmer
      // (the fade is the tell, visible from frame one); the dish's motes
      // are live cells (a kill FISSIONS them — one generation, game.killEnemy).
      // b59.84: both are MOTE-TRUE tells — a converted batch (spitters /
      // husks) spawns clean, no shimmer, no fission.
      if (kind === 'mote' && actAvailable(game, e, 'summon', 'darkspawn')) me.fadeT = CFG.warden.acts.darkspawn.fade;
      if (kind === 'mote' && actAvailable(game, e, 'summon', 'fission')) me.fission = 1;
      game.enemies.push(me);
    }
    game.audio.play('boss');
    e.state = 'chase';
    e.stateT = restInterval(tempo, e.restMul);
    return;
  }

  if (e.state === 'bloomTell') {
    // b59.28 (FE act): the sprouts are the TELL — the hornet holds over the
    // pods (the garden grows; it does not hunt its own bloom). At the end
    // the motes break ground exactly where the pods stood.
    moveToward(e, p, e.speed * 0.3 * rest, dt);
    if (e.stateT <= 0) {
      const base = CFG.creatures.mote.speed;
      for (const bp of e.bloomPts) {
        if (game.enemies.length >= CFG.spawn.maxConcurrent) break; // the cap is the cap
        const me = makeEnemy('mote', bp.x, bp.y, swarmScale(game.depth)); // b59.165
        me.speed = base * rand(0.55, 1.5);
        me.kbx = bp.ox * rand(90, 210); me.kby = bp.oy * rand(90, 210);
        spawnParticle(game, bp.x, bp.y, '#9dff70', 4, 90, 0.4); // the sprout pop
        game.enemies.push(me);
      }
      e.bloomPts = null;
      game.audio.play('boss');
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'meteor') {
    // b59.28 (FE act): THE PULSAR SHEDS ITS STARS. The marks are the
    // strike's grammar — they sit where the player WAS (mark 0 = the
    // player's spot); 0.9s to cross, 0.45s to fall, a small AoE where
    // each star lands. The pulsar aims slow (0.3×) — the stars, not the
    // body, are the verb.
    const mt = CFG.warden.acts.meteor;
    e.meteorT += dt;
    moveToward(e, p, e.speed * 0.3 * rest, dt);
    for (const m of e.meteors) {
      const tf = m.t0 + mt.tele, ti = tf + mt.fall;
      if (!m.falling && e.meteorT >= tf) m.falling = true;
      if (!m.landed && e.meteorT >= ti) {
        m.landed = true;
        spawnParticle(game, m.x, m.y, '#ffe9b0', 8, 120, 0.4);
        if (Math.hypot(p.x - m.x, p.y - m.y) < mt.r + p.radius && p.invuln <= 0 && !p.dashActive) {
          game.threatHit(m.x, m.y, e.dmg * mt.dmgMul, null, true, 'meteor'); // rides the Warden's tier dmg; b59.32: the impact point chooses the body
        }
        game.kinDisc(m.x, m.y, mt.r, e.dmg * mt.dmgMul, null); // b59.156: the star's blast reaches the friend on his own radius
        if (!e.meteorHitSnd) { e.meteorHitSnd = true; game.audio.play('shockwave'); game.addShake(6); }
      }
    }
    if (e.stateT <= 0) {
      e.meteors = null;
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'ocWindup') {
    // b59.28 (FE act): the still windup — the Corrupt Core stands, runs
    // white-hot (render reads the windup like the frenzy), and throws
    // nothing. 0.8s to answer the tempo that's coming.
    if (e.stateT <= 0) {
      e.frenzyT = CFG.warden.acts.overclock.dur;
      e.state = 'chase';
      e.stateT = 0.6 * tempo; // the first verb comes fast — the frenzy opens hot
      game.audio.play('boss');
    }
    return;
  }

  if (e.state === 'ocCooldown') {
    // b59.28 (FE act): the burnout — the Core drifts at 0.5× and vents
    // (render reads e.state); it throws nothing. Free shots land on the
    // cooling mass — the release beat of the pressure.
    moveToward(e, p, e.speed * 0.5 * rest, dt);
    if (e.stateT <= 0) { e.state = 'chase'; e.stateT = restInterval(tempo, e.restMul); }
    return;
  }

  if (e.state === 'sporeWind') {
    // b59.28 (FE act): THE HERON DIPS — a still, head-down windup on the
    // locked spot (the aim-lock grammar: the blob locks where the player
    // WAS). The heron holds (the bog does not hunt); the dip is the tell.
    const sp = CFG.warden.acts.spore;
    if (e.stateT <= 0) {
      const d = Math.max(1, dist(e.x, e.y, e.sporeX, e.sporeY));
      spawnEProj(game, e.x, e.y, Math.atan2(e.sporeY - e.y, e.sporeX - e.x), {
        speed: sp.speed, dmg: e.dmg * sp.dmgMul, radius: sp.radius,
        life: d / sp.speed + 0.25, color: sp.color, boss: true, spore: true,
      });
      game.audio.play('boss');
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'aeWindup') {
    // b59.28 (FE act): the facets ASSEMBLE — a still 0.6s tell, no
    // movement, nothing thrown. b59.114 (audit, FE): the old "render draws
    // the ward rising" claim was stale — there is no aeWindup render branch;
    // the still body IS the windup and the ward renders from `aegis`
    // onward (render.js:5627). It is a DEFENSE, so the frame-1 tell floor
    // does not apply; the drop's 18-shot radial is visible in flight.
    if (e.stateT <= 0) {
      const ae = CFG.warden.acts.aegis;
      e.aegisT = ae.dur;
      e.aegisMax = ae.dur;
      e.aegisHp = ae.hp;
      e.aegisMaxHp = ae.hp;
      e.state = 'aegis';
      e.stateT = ae.dur;
      game.audio.play('phase');
    }
    return;
  }

  if (e.state === 'aegis') {
    // b59.28 (FE act): THE FACET WARD — damage taken drops to dmgMul while
    // the ward lives (game.damageEnemy reads e.aegisT; each hit counts FULL
    // against aegisHp, so a focused burst breaks it early — the shield is
    // a window to spend your tools on, or kite). The geode drifts slowly
    // behind it: a tanky beat, not a fortress.
    e.aegisT -= dt;
    moveToward(e, p, e.speed * 0.4 * rest, dt);
    if (e.aegisT <= 0 || e.stateT <= 0) {
      // the ward DROPS (time or break) — the stored light is released:
      // the radial's shape, the act's budget, the Warden's tier dmg.
      const ae = CFG.warden.acts.aegis;
      for (let i = 0; i < ae.burstN; i++) {
        const a = (i / ae.burstN) * TAU + rand(-0.06, 0.06);
        spawnEProj(game, e.x, e.y, a, { speed: ae.burstSpeed, dmg: e.dmg * ae.burstDmg, radius: 7, life: 3.2, color: '#ff8a8a', boss: true });
      }
      e.aegisT = 0; e.aegisHp = 0;
      game.audio.play('boss');
      game.addShake(8);
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'shockwave') {
    // A2+ "don't be HERE": it stops moving (a readable wind-up), then fires the
    // expanding ground ring. The ring itself is a single game field, ticked in
    // game.updateShockwave — only one boss exists at a time.
    if (e.stateT <= 0) {
      // b59.69 (player: "half the original speed but scale it up so it always
      // reached the edge of the area no matter where it starts"): the sweep is
      // sized to the FAR RIM — dist(origin→centre) + arena.r — so the whole
      // room is the zone and "be outside the ring" is never an answer. The
      // ring (230) is slower than the walk (290): run until the wall ends
      // your options, then dash over the line.
      const a = game.arena;
      game.shockwave = { x: e.x, y: e.y, r: 0, max: a ? Math.hypot(e.x - a.x, e.y - a.y) + a.r : CFG.warden.shockwave.radius, speed: CFG.warden.shockwave.speed, hit: false, kinHit: false, dmgMul: e.enrageMul || 1 }; // b59.116: the ring bites with the enrage multiplier (game.js reads sw.dmgMul)
      game.audio.play('shockwave');
      game.addShake(6);
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'strike') {
    // R59.20 (FE): the Tempest CALLS THE WEATHER. The channel locked at
    // declaration (a random angle through the player's LAST position) and
    // the windup is the CROSS window — it lands as an instant damage band
    // you cannot out-run. The first verb in the campaign that rewards
    // position history: the ring marks where you WERE, staying still is
    // the kill.
    if (e.stateT <= 0) {
      const st = CFG.warden.acts.strike;
      const pl = game.player;
      // b59.158 (player, device: "should do two lines, the second at 90°"):
      // the Tempest now CALLS THE WEATHER twice — a cross of two perpendicular
      // bolts. Each is the same tier-dmg channel; the i-frames (player) and the
      // friend's own i-frames mean a body at the crossing pays once, not twice.
      const angs = [e.strikeAng, e.strikeAng + Math.PI / 2];
      for (const ang of angs) {
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const nx = -sa, ny = ca; // this bolt's normal
        const dx = pl.x - e.strikeX, dy = pl.y - e.strikeY;
        if (Math.abs(dx * nx + dy * ny) < pl.radius + st.width / 2 && pl.invuln <= 0 && !pl.dashActive) {
          // b59.32: the point of the channel under you chooses the body.
          const t = dx * ca + dy * sa;
          game.threatHit(e.strikeX + ca * t, e.strikeY + sa * t, e.dmg * st.dmgMul, null, true, 'strike'); // rides the Warden's tier dmg
        }
        { // b59.156: the channel reaches the friend — point-to-line distance on his own radius
          const k = pl.kin;
          if (k && k.alive) {
            const kdx = k.x - e.strikeX, kdy = k.y - e.strikeY;
            if (Math.abs(kdx * nx + kdy * ny) < k.radius + st.width / 2) game.damageKin(e.dmg * st.dmgMul, null);
          }
        }
        for (let i = -6; i <= 6; i++) { // the bolt's afterglow down this channel
          spawnParticle(game, e.strikeX + ca * i * 70, e.strikeY + sa * i * 70, '#dff4ff', 2, 70, 0.4);
        }
      }
      game.audio.play('shockwave');
      game.addShake(10);
      game.strikeFX = { x: e.strikeX, y: e.strikeY, angs, t: 0.18, seed: rand(0, 1e6) }; // R59.20 FE fold: the impact is LIGHTNING (white-blue), not red; b59.158: both bolts
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'wellSwell') {
    // b59.25 (FE): the TELL — the star swells a visible step and red-shifts
    // (render reads e.wellAmt), while the pull ramps in with it. The room
    // is leaning before the pull ever touches the player.
    const w = CFG.warden.acts.well;
    e.wellAmt = clamp(1 - e.stateT / w.swell, 0, 1);
    if (e.stateT <= 0) { e.state = 'wellHold'; e.stateT = w.hold; }
    return;
  }

  if (e.state === 'wellHold') {
    // b59.25 (FE): the pull is live (game.js / updateMote / updateEProj
    // read e.wellAmt). The star holds nearly still — a red giant doesn't
    // chase — drifting in at 0.15×. It throws nothing: the pressure
    // inverts from "dodge the verb" to "hold your position".
    e.wellAmt = 1;
    moveToward(e, p, e.speed * 0.15 * rest, dt);
    if (e.stateT <= 0) { e.state = 'wellCollapse'; e.stateT = CFG.warden.acts.well.collapse; }
    return;
  }

  if (e.state === 'wellCollapse') {
    // b59.25 (FE): the implosion — the star snaps back to size (wellAmt
    // → 0, the pull fades out with it), the music snaps back, and the
    // fight exhales for a beat before the normal verb pool resumes.
    const w = CFG.warden.acts.well;
    e.wellAmt = clamp(e.stateT / w.collapse, 0, 1);
    if (e.stateT <= 0) {
      e.wellAmt = 0;
      // b59.139 (device: "just not start the moves cooldown till it
      // stops"): the 9s arms NOW — the pull is over, the fight exhales.
      e.cds = e.cds || {};
      e.cds.well = CFG.warden.cooldowns.well || 9.0;
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'ballStand') {
    // b59.67 (device): the FIRST beat of the tell — the shark STOPS.
    // A predator that sizes you up: perfectly still (no drift, no
    // throw) while the large red ring fades in around the locked
    // centre (render.js). The stand is the read: middle or out.
    if (e.stateT <= 0) {
      e.state = 'ballSwim';
      e.stateT = CFG.warden.acts.ball.swim;
      game.audio.play('shockwave'); // the burst — the swim starts
    }
    return;
  }

  if (e.state === 'ballSwim') {
    // b59.67 (device): the QUICK SWIM — the shark eases onto the ring
    // and laps it (~a full lap, facing along the water). The BODY is
    // the threat: standard Warden contact on the normal pass, so the
    // ring's line is where it bites. The middle (inside the lap) and
    // outside are both clean — the answers the tell promises.
    const b = CFG.warden.acts.ball;
    e.loopT += dt / b.swim;
    const u = Math.min(1, e.loopT);
    const lr = e.loopR0 + (b.ringR - e.loopR0) * Math.min(1, e.loopT / 0.17); // ease onto the ring (no snap)
    const a = e.loopAng0 + u * Math.PI * 1.9; // ~a full lap
    e.x = e.ballX + Math.cos(a) * lr;
    e.y = e.ballY + Math.sin(a) * lr;
    e.angle = a + Math.PI / 2; // face along the lap
    if (e.stateT <= 0) {
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'stompLift') {
    // b59.27 (FE act): THE FOUNDRY SLAMS — the lift is the tell AND the
    // Warden's committed, vulnerable moment: it throws nothing and
    // closes the gap to the locked stomp point at a speed that ARRIVES
    // exactly at impact (a heavy lunge you can dodge — free shots land
    // on the airborne mass). The ghost line (drawn from e.stompX/Y/ang
    // + e.stompJag) is the announcement: read the line, step off it.
    const d = dist(e.x, e.y, e.stompX, e.stompY);
    if (d > 1) {
      const v = Math.max(e.speed * 2.5, d / Math.max(e.stateT, 1 / 60));
      e.x += ((e.stompX - e.x) / d) * v * dt;
      e.y += ((e.stompY - e.y) / d) * v * dt;
    }
    e.angle = angleTo(e.x, e.y, e.stompX, e.stompY);
    if (e.stateT <= 0) {
      // b59.78 (device: "it was doing a move that looked like a
      // shockwave attack"): the delivery ring is GONE — it wore the
      // shock verb's red identity (a high-level move, minus its
      // telegraph); the red wave is the shock verb's alone (d4+). The
      // crack at the locked point is the VERB and the work: the line
      // itself is inert, and the FOUNDRY PLACES three saws on it from
      // this very point (the crack's centre) — they ride the line until
      // it cools, 0.8× a body touch each.
      e.x = e.stompX; e.y = e.stompY;
      game.addCrack(e.stompX, e.stompY, e.stompAng, e.stompJag, false, {
        burn: false,
        ang2: e.stompAng2, jag2: e.stompJag2, // b59.179: the L's second leg
        saws: { dmg: CFG.warden.acts.stomp.saws.dmgMul * e.dmg }, // 0.8× the boss's contact, at placement
      });
      game.addShake(24); // the campaign's biggest (the boss-kill hitstop shake is 18)
      game.audio.play('stompImpact');
      e.state = 'stompLand';
      e.stateT = CFG.warden.acts.stomp.land;
    }
    return;
  }

  if (e.state === 'stompLand') {
    // b59.27 (FE): the aftermath breath — the crack hisses, the plates
    // settle, the Foundry stands on the point it just broke and throws
    // nothing (the saws are the crack's — placed on their own cadence,
    // b59.78).
    moveToward(e, p, e.speed * 0.3 * rest, dt);
    if (e.stateT <= 0) { e.state = 'chase'; e.stateT = restInterval(tempo, e.restMul); }
    return;
  }

  // --- b59.37: the base pool's zones (drop / field / echo) ------------
  // Same fairness grammar as every act — the tell is visible from frame
  // one, and a reader has a clean answer (walk out of the drop, triage
  // the field, keep moving off the trail).

  if (e.state === 'sweepDrop') {
    // THE CAVE DROPS (b59.41 player call: "it just appears under you and
    // gives you time to move out"). Each disc lands where the player IS
    // at the moment it falls, ticks its pie-clock fuse, burns white-hot,
    // and DETONATES — one hit for anyone still standing on it. The pie
    // clock is the whole read (the field's visual language).
    const sw = CFG.warden.acts.sweep;
    if (e.dropsSpawned < e.drops.length) {
      e.dropT -= dt;
      while (e.dropT <= 0 && e.dropsSpawned < e.drops.length) {
        const d = e.drops[e.dropsSpawned++];
        if (e.dropsSpawned === 1) {
          d.x = p.x; d.y = p.y; // the first still lands under the feet (b59.41)
        } else {
          // b59.131 (player, device: "all the sweeps end up on top of
          // each other — spread them out more, each one should only just
          // touch the last and walk towards the player"): the disc lands
          // one DIAMETER from the last (radius + radius = size: just
          // touching), walking toward where the player IS; standing on
          // the last (the 60px degenerate) falls back to the
          // Warden→player line locked at the cast — the chain walks
          // past the player, away from the Warden. The chain stays in
          // the room (the arena rim clamps it).
          const prev = e.drops[e.dropsSpawned - 2]; // the disc before this one
          let dx = p.x - prev.x, dy = p.y - prev.y;
          const dl = Math.hypot(dx, dy);
          if (dl < 60) { dx = e.dropDirX; dy = e.dropDirY; }
          else { dx /= dl; dy /= dl; }
          d.x = prev.x + dx * prev.size; d.y = prev.y + dy * prev.size;
          const ac2 = game.arena;
          if (ac2) {
            const dc = Math.hypot(d.x - ac2.x, d.y - ac2.y);
            const maxD = ac2.r - d.size / 2;
            if (dc > maxD) { d.x = ac2.x + (d.x - ac2.x) / dc * maxD; d.y = ac2.y + (d.y - ac2.y) / dc * maxD; }
          }
        }
        d.live = true;
        e.dropT += sw.stagger;
      }
    }
    for (const d of e.drops) {
      if (!d.live) continue;
      if (d.done) { d.popT -= dt; continue; }
      d.t += dt;
      if (d.t >= (d.fuse || sw.fuse)) {
        // the beat: it burns white and goes off. One hit, with the
        // i-frame and dash grammar every other verb holds.
        d.done = true;
        d.popT = sw.flash;
        const half = d.size / 2 + p.radius * 0.6;
        if (!d.hit && Math.hypot(p.x - d.x, p.y - d.y) < half && p.invuln <= 0 && !p.dashActive) {
          d.hit = true;
          game.threatHit(p.x, p.y, e.dmg * sw.dmgMul, null, true, 'sweep');
        }
        game.kinDisc(d.x, d.y, d.size / 2, e.dmg * sw.dmgMul, null); // b59.156: the drop's blast at the DROP's position (was the player's)
        game.audio.play('shockwave');
        game.addShake(12);
        spawnParticle(game, d.x, d.y, '#ffd7d7', 16, 140, 0.5);
      }
    }
    if (e.stateT <= 0) {
      e.drops = null;
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'fieldSlam') {
    // the press. b59.99: the zones are NOT marked during the crouch —
    // they appear one at a time once the floor starts ticking, each
    // with its own full 1.0s fuse (the crouch stays the Warden's
    // committed, vulnerable beat).
    if (e.stateT <= 0) {
      const fd = CFG.warden.acts.field;
      e.state = 'field';
      e.stateT = fd.appear + (fd.n - 1) * fd.step + fd.fuse + 0.3;
    }
    return;
  }

  if (e.state === 'field') {
    // the floor ticks: zones APPEAR staggered (b59.99: nearest first,
    // 0.45s apart) and each pops on its own full fuse (1.0s for all —
    // the triage order is now the appearance order). The Warden drifts
    // (0.3×): the floor is the verb, not the body.
    moveToward(e, p, e.speed * 0.3 * rest, dt);
    const fd = CFG.warden.acts.field;
    let anyPop = false;
    for (const z of e.fieldZones) {
      if (z.popT > 0) { z.popT -= dt; continue; }
      if (!z.shown) {
        z.appear -= dt;
        if (z.appear <= 0) {
          // b59.162: the RE-LOCK — place the zone around where the player
          // IS at its appearance, not where they were at the press (the
          // run-off-the-press hole, see the cast comment). Same spread +
          // arena clamp as the cast. Kiting in a line, the cave paves the
          // trail you just ran — the read the verb was always reaching for.
          let tries = 0;
          do {
            const a = rand(0, TAU), rr = Math.sqrt(Math.random()) * fd.maxSpawn;
            z.x = p.x + Math.cos(a) * rr; z.y = p.y + Math.sin(a) * rr;
          } while (tries++ < 8 && game.arena && Math.hypot(z.x - game.arena.x, z.y - game.arena.y) > game.arena.r * 0.8);
          z.shown = true; // on the floor: its 1.0s fuse is live
        }
        continue;
      }
      z.t -= dt;
      if (!z.popped && z.t <= 0) {
        z.popped = true;
        z.popT = 0.25;
        anyPop = true;
        if (Math.hypot(p.x - z.x, p.y - z.y) < fd.r + p.radius && p.invuln <= 0 && !p.dashActive) {
          game.threatHit(z.x, z.y, e.dmg * fd.dmgMul, null, true, 'field');
        }
        game.kinDisc(z.x, z.y, fd.r, e.dmg * fd.dmgMul, null); // b59.156: the field's pop reaches the friend on his own radius
        spawnParticle(game, z.x, z.y, '#ffb27a', 6, 90, 0.35);
      }
    }
    if (anyPop && !e.fieldPopSnd) { e.fieldPopSnd = true; game.audio.play('shockwave'); game.addShake(5); }
    if (e.stateT <= 0) {
      e.fieldZones = null;
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'echoTrail') {
    // the lunge's path is still ticking: the four zones pop staggered
    // down the line. The Warden resumes its hunt at 0.5× (the trail,
    // not the body, is the verb).
    moveToward(e, p, e.speed * 0.5 * rest, dt);
    const ec = CFG.warden.acts.echo;
    let anyPop = false;
    for (const z of e.echoZones) {
      if (z.popT > 0) { z.popT -= dt; continue; }
      z.t -= dt;
      if (!z.popped && z.t <= 0) {
        z.popped = true;
        z.popT = 0.25;
        anyPop = true;
        if (Math.hypot(p.x - z.x, p.y - z.y) < ec.r + p.radius && p.invuln <= 0 && !p.dashActive) {
          game.threatHit(z.x, z.y, e.dmg * ec.dmgMul, null, true, 'echo');
        }
        game.kinDisc(z.x, z.y, ec.r, e.dmg * ec.dmgMul, null); // b59.156: the trail's pop reaches the friend on his own radius
        spawnParticle(game, z.x, z.y, '#ff8a8a', 5, 80, 0.3);
      }
    }
    if (anyPop && !e.echoPopSnd) { e.echoPopSnd = true; game.audio.play('shockwave'); game.addShake(4); }
    if (e.stateT <= 0) {
      e.echoZones = null;
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  // --- b59.41: the room-verbs (seam / pursuit / heart) --------------------
  // The kiting-range complaint, answered: three verbs that land on you
  // from ANYWHERE in the arena. Same fairness grammar — the tell is up
  // from frame one, the Warden stands still while it commits (free shots
  // land), and the reader's answer is written on the room.

  if (e.state === 'seamMark') {
    // THE LINE IS UP (the tell) — a full-arena seam at your position.
    // The Warden holds, still and vulnerable, while the line charges.
    if (e.stateT <= 0) {
      e.state = 'seamFlash';
      e.stateT = CFG.warden.acts.seam.flash;
    }
    return;
  }

  if (e.state === 'seamFlash') {
    // the seam burns. One hit per seam (the flash is a beat, not a tick):
    // a reader who crossed the line is clear, a lingerer eats it once.
    const sm = e.seam;
    if (sm) {
      const dx = sm.x2 - sm.x1, dy = sm.y2 - sm.y1;
      const L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - sm.x1) * dx + (p.y - sm.y1) * dy) / L2));
      const cx = sm.x1 + t * dx, cy = sm.y1 + t * dy;
      if (!sm.hit && Math.hypot(p.x - cx, p.y - cy) < sm.w / 2 + p.radius * 0.6 && p.invuln <= 0 && !p.dashActive) {
        sm.hit = true;
        game.threatHit(p.x, p.y, e.dmg * CFG.warden.acts.seam.dmgMul, null, true, 'seam');
      }
      game.kinSeg(sm.x1, sm.y1, sm.x2, sm.y2, sm.w / 2, e.dmg * CFG.warden.acts.seam.dmgMul, null); // b59.156: the seam reaches the friend on his own radius
    }
    if (e.stateT <= 0) {
      e.seam = null;
      game.audio.play('shockwave');
      game.addShake(6);
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'pursuitSpawn') {
    // the cast + the stagger: the hunters leave the Warden one by one.
    // b59.143 (player: "one to the left and one to the right (still
    // spaced out in time) it might make the players dodging more
    // interesting"): they FLANK — the first exits one side of the
    // Warden→you axis, the second the OTHER side (lead side random per
    // cast): two arcs arriving from opposite directions instead of one
    // converging column. They still home (2.4 rad/s), so the flank is
    // the early read — step toward the open side, and the axis is where
    // they converge.
    const pu = CFG.warden.acts.pursuit;
    e.pursuitT -= dt;
    if (e.pursuitT <= 0 && e.pursuitLeft > 0) {
      if (e.pursuitSide === undefined) e.pursuitSide = rand() < 0.5 ? 1 : -1;
      const a = Math.atan2(wty - e.y, wtx - e.x) + e.pursuitSide * pu.flank + rand(-0.15, 0.15);
      e.pursuitSide = -e.pursuitSide; // the next hunter takes the other side
      spawnEProj(game, e.x, e.y, a, {
        speed: pu.speed, radius: pu.radius, dmg: e.dmg * pu.dmgMul,
        life: pu.life, color: e.color, boss: true, pursuit: true,
      });
      e.pursuitLeft--;
      e.pursuitT = pu.stagger;
    }
    if (e.stateT <= 0) {
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  // --- b59.38: the twelve world signatures --------------------------------
  if (e.state === 'unravel') {
    // THE BODY UNRAVELS — the three phantom anchors hold (the body is
    // still and vulnerable: free shots land on the mass while the
    // ghosts aim). Each line is locked at the tell.
    if (e.stateT <= 0) {
      const un = CFG.warden.acts.unravel;
      e.state = 'unravelFire';
      e.stateT = 2 * un.stagger + 0.6;
      e.unravelT = 0;
    }
    return;
  }

  if (e.state === 'unravelFire') {
    // the segments LUNGE: each phantom throws its dart on its own
    // clock (staggered — the read is three separate lines, each with
    // its own answer: leave the line).
    const un = CFG.warden.acts.unravel;
    e.unravelT += dt;
    for (const ph of e.unravelPhants) {
      if (!ph.fired && e.unravelT >= ph.t) {
        ph.fired = true;
        spawnEProj(game, ph.x, ph.y, ph.ang, { speed: un.speed, dmg: e.dmg * un.dmgMul, radius: un.radius, life: un.life, color: '#ff6a6a', boss: true });
        spawnParticle(game, ph.x, ph.y, '#8fb4ff', 6, 90, 0.4);
      }
    }
    if (e.stateT <= 0) {
      e.unravelPhants = null;
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'stillness') {
    // THE STILLNESS — the Warden stands STILL in the frozen room (the
    // swarm is locked by game.frozenT; the floor fogs over — the
    // render's frost bloom). The 2s of quiet is the gift AND the tell:
    // when it ends, the lunge is FAST.
    if (e.stateT <= 0) {
      e.stillLunge = true;
      e.state = 'telegraph';
      e.stateT = CFG.warden.chargeTelegraph;
      game.audio.play('boss');
    }
    return;
  }

  if (e.state === 'cloak') {
    // THE CLOAK — the Deep One is GONE (untargetable: the body fades
    // out in the render, shots pass through in game.js). Its reappearance
    // mark CHASES the player (b59.64): each frame it steps toward the
    // live "150px behind the player" point at rate `track` — standing
    // still lets it settle behind you (the old ambush), running puts the
    // sting out of reach. The burrowing light in render.js draws exactly
    // this mark, so the telegraph is the truth. When the vanish runs out
    // it reappears at the mark and stings. The fallback (no mark — forced
    // state in tests) keeps the old live-behind-the-player resolution.
    const cl = CFG.warden.acts.cloak;
    // b59.176 (player, device: "pause the indicator 0.5s before it emerges
    // and have it come out THERE"): during the last holdFreeze the mark
    // STOPS chasing — the landing spot is locked for a readable beat, and
    // the surface below resolves at the frozen mark. The lure light freezes
    // with it in the render (its size swell keeps the countdown honest).
    if (e.cloakX !== undefined && e.stateT > (cl.holdFreeze || 0)) {
      const cdx = e.x - wtx, cdy = e.y - wty;
      const cd = Math.hypot(cdx, cdy) || 1;
      const ix = wtx - (cdx / cd) * cl.gap, iy = wty - (cdy / cd) * cl.gap;
      const f = Math.min(1, (cl.track || 3) * dt);
      e.cloakX += (ix - e.cloakX) * f;
      e.cloakY += (iy - e.cloakY) * f;
      e.cloakTrail.push({ x: e.cloakX, y: e.cloakY });
      if (e.cloakTrail.length > 40) e.cloakTrail.shift();
    }
    if (e.stateT <= 0) {
      const ox = e.x, oy = e.y;
      if (e.cloakX !== undefined) {
        e.x = e.cloakX; e.y = e.cloakY;
      } else {
        const dx = e.x - wtx, dy = e.y - wty;
        const d = Math.hypot(dx, dy) || 1;
        // behind the player = the far side of them from where the Deep One
        // was (the player is looking at the threat; its back is the far side).
        e.x = wtx - (dx / d) * cl.gap;
        e.y = wty - (dy / d) * cl.gap;
      }
      spawnParticle(game, ox, oy, '#7a86a8', 10, 110, 0.5); // the fade-out settles
      burst(game, e.x, e.y, e.color, 12, 150, 0.5);          // the reappearance
      game.addShake(6);
      const off = rand(0, TAU); // one shared rotation: a true radial, not ten random shots
      for (let i = 0; i < cl.stingN; i++) {
        const a = (i / cl.stingN) * TAU + off;
        spawnEProj(game, e.x, e.y, a, { speed: cl.stingSpeed, dmg: e.dmg * cl.stingDmg, radius: 8, life: cl.stingLife, color: e.color, boss: true });
      }
      game.audio.play('shockwave');
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'bleed') {
    // THE BLEED — the blot falls. At the end of the tell it lands
    // aim-locked and starts to SPREAD (the pools pass grows it and
    // burns on contact for its life).
    const bl = CFG.warden.acts.bleed;
    if (e.stateT <= 0) {
      e.pools = e.pools || [];
      e.pools.push({
        x: e.bleedX, y: e.bleedY, r: bl.r0, r0: bl.r0, growTo: bl.r1,
        growT: bl.growT, growT0: bl.growT, life: bl.life, tick: bl.tick,
        // b59.179: the FIRST bite is a full cadence after landing (was
        // tickT: 0 — it bit on the landing frame, "immediately starts
        // damaging"). The tell (0.7s) + this (0.8s) = 1.5s from lock to
        // first sting for a player standing in the locked spot.
        tickT: bl.tick,
        dmgMul: bl.dmgMul, cause: 'bleed', kind: 'ink',
      });
      spawnParticle(game, e.bleedX, e.bleedY, '#4a3b7a', 10, 100, 0.5);
      game.addShake(5);
      game.audio.play('bleedLand'); // b59.114 (audit, FE): the landing is the signature's first beat — a soft heavy slop (it was silent)
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'pinball') {
    // THE GUMDROP PINBALL — the balls move, bounce off the arena's
    // wall, and bite on contact (the game's i-frames gate the cadence).
    // The Warden kites them at 0.5×: the balls are the verb, not the body.
    const pb = CFG.warden.acts.pinball;
    const ac = game.arena ? { x: game.arena.x, y: game.arena.y, r: game.arena.r } : { x: e.x, y: e.y, r: 550 };
    moveToward(e, p, e.speed * 0.5 * rest, dt);
    for (const b of e.pinballs) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      const ddx = b.x - ac.x, ddy = b.y - ac.y;
      const d = Math.hypot(ddx, ddy);
      if (d + pb.r > ac.r) { // ricochet off the arena wall
        const nx = ddx / (d || 1), ny = ddy / (d || 1);
        const dot = b.vx * nx + b.vy * ny;
        if (dot > 0) { b.vx -= 2 * dot * nx; b.vy -= 2 * dot * ny; }
        b.x = ac.x + nx * (ac.r - pb.r);
        b.y = ac.y + ny * (ac.r - pb.r);
      }
      if (Math.hypot(p.x - b.x, p.y - b.y) < pb.r + p.radius && p.invuln <= 0 && !p.dashActive) {
        game.threatHit(b.x, b.y, e.dmg * pb.dmgMul, null, true, 'pinball');
      }
      game.kinDisc(b.x, b.y, pb.r, e.dmg * pb.dmgMul, null); // b59.156: the ball reaches the friend on his own radius
    }
    if (e.stateT <= 0) {
      e.pinballs = null;
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'nestTell') {
    // THE NEST — the marked spot SPROUTS (0.8s, the garden's fairness
    // grammar). Then the nest becomes a real body: shootable, hatching.
    if (e.stateT <= 0) {
      const ns = CFG.warden.acts.nest;
      if (game.enemies.length < CFG.spawn.maxConcurrent) {
        const ns_ = makeEnemy('husk', e.nestX, e.nestY, swarmScale(game.depth)); // b59.165
        ns_.speed = 0;                 // the nest does not walk
        ns_.dmg = 0;                   // it does not bite — it HATCHES
        ns_.radius = ns.nestR;
        ns_.hp = CFG.creatures.husk.hp * swarmScale(game.depth) * (ns.nestHp / CFG.creatures.husk.hp); // b59.165: the nest rides the meat
        ns_.maxHp = ns_.hp;
        ns_.kbx = 0; ns_.kby = 0;
        ns_.nest = true;
        game.enemies.push(ns_);
        e.nestRef = ns_;
      }
      e.hatchT = CFG.warden.acts.nest.hatchEvery;
      e.hatches = 0;
      e.state = 'nest';
      e.stateT = CFG.warden.acts.nest.hatchEvery * CFG.warden.acts.nest.hatches;
    }
    return;
  }

  if (e.state === 'nest') {
    // the nest HATCHES a wave of bugs every hatchEvery seconds — and it
    // is a real enemy body: breaking it (or its 4th hatch) ends the move.
    // The hornet kites at 0.5× while it tends the garden.
    const ns = CFG.warden.acts.nest;
    moveToward(e, p, e.speed * 0.5 * rest, dt);
    if (e.nestRef && e.nestRef.dead) { // the player broke it: the move ends
      e.nestRef = null;
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
      return;
    }
    e.hatchT -= dt;
    if (e.hatchT <= 0) {
      e.hatchT = ns.hatchEvery;
      e.hatches++;
      if (e.nestRef) {
        for (let i = 0; i < ns.hatchN && game.enemies.length < CFG.spawn.maxConcurrent; i++) {
          const a = rand(0, TAU), rr = rand(30, 60);
          const m = makeEnemy('mote', e.nestRef.x + Math.cos(a) * rr, e.nestRef.y + Math.sin(a) * rr, swarmScale(game.depth)); // b59.165
          m.kbx = Math.cos(a) * rand(60, 120); m.kby = Math.sin(a) * rand(60, 120);
          game.enemies.push(m);
        }
        spawnParticle(game, e.nestRef.x, e.nestRef.y, '#9dff70', 8, 100, 0.4);
        if (e.hatches >= ns.hatches) e.nestRef.dead = true; // it withers
      }
    }
    if (e.stateT <= 0) {
      e.nestRef = null;
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'gazeLock') {
    // THE IDOL'S GAZE — the sentinel HOLDS its line (still and
    // vulnerable, the line locked at the tell). Then the bolt flies.
    const gz = CFG.warden.acts.gaze;
    if (e.stateT <= 0) {
      // b59.124 (player, device: "the bolt didn't even always live long
      // enough to reach the point it targeted"): the life is now
      // DISTANCE-BASED — exactly long enough to cover the locked point
      // plus a beat (the old fixed 0.8s expired ~416px short at 520 px/s,
      // so a bolt aimed at the far side of the arena died in transit).
      const gzd = Math.hypot(e.gazeX - e.x, e.gazeY - e.y);
      spawnEProj(game, e.x, e.y, e.gazeAng, { speed: gz.boltSpeed, dmg: e.dmg * gz.dmgMul, radius: gz.boltR, life: gzd / gz.boltSpeed + 0.15, color: e.color, boss: true, gaze: true });
      game.audio.play('boss');
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'forkCast') {
    // b59.129 (player): the read — the Spoon STANDS STILL while it calls
    // the steel in (a FULL stop: the stop IS the tell — no scratch line,
    // the slow visible crossing is the warning). When it's over the fork
    // surfaces at the rim on the kitchen side — the lane locks through
    // the player and OUT the far rim (the full crossing) — and the
    // Warden ATTACKS ON: the fork then runs on its own clock (the flight
    // block above), and the 8s heartbeat starts at the despawn.
    if (e.stateT <= 0) {
      const ac = game.arena ? { x: game.arena.x, y: game.arena.y, r: game.arena.r } : { x: e.x, y: e.y, r: 550 };
      const ai = Math.atan2(ac.y - p.y, ac.x - p.x); // player→centre: the "kitchen" side
      const x0 = ac.x + Math.cos(ai) * ac.r, y0 = ac.y + Math.sin(ai) * ac.r;
      const dl = Math.hypot(p.x - x0, p.y - y0) || 1;
      const ddx = (p.x - x0) / dl, ddy = (p.y - y0) / dl; // spawn→player, unit
      // b59.158 (device: "it despawns like halfway"): the old len was
      // `dl + arenaR`, which only reaches the far rim when the player sits at
      // the centre — near the spawn side it stopped at the middle. The fork now
      // runs the FULL rim-to-rim chord: for a ray starting ON the circle and
      // pointing inward, the far rim is at distance -2·(P0−C)·d. +40 clears it.
      // b59.176 (device: "the fork is supposed to cross the full arena"):
      // +fk.tail on top — the despawn waits until the WHOLE fork (handle
      // included) has cleared the far rim, not just the body centre.
      const chord = -2 * ((x0 - ac.x) * ddx + (y0 - ac.y) * ddy);
      const fk2 = CFG.warden.acts.fork;
      e.forkA = { x0, y0, dx: ddx, dy: ddy, len: chord + 40 + fk2.tail };
      e.forkT = 0;           // distance traveled along the lane
      e.forkX = x0; e.forkY = y0;
      e.forkHit = false;     // b59.179: the shot-stop is gone — one tine hit per crossing, no counter
      game.audio.play('forkSlide');
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul); // attack on while it crosses
    }
    return;
  }

  if (e.state === 'chalkMark') {
    // THE CHALK CIRCLE — the full circle is drawn on your position
    // (0.4s): the lock is visible from frame one.
    if (e.stateT <= 0) {
      e.state = 'chalkShrink';
      e.stateT = CFG.warden.acts.chalk.shrink;
    }
    return;
  }

  if (e.state === 'chalkShrink') {
    // the circle SHRINKS onto its final radius (the whole shrink is
    // the tell — 1.4s total to clear a 150px lock, a 290 px/s walk).
    // At the end it detonates at the final radius, deadlier than
    // anything else in the menu (the precision is the point).
    const ch = CFG.warden.acts.chalk;
    const u = 1 - Math.max(0, e.stateT) / ch.shrink;
    e.chalkR = ch.r0 + (ch.r1 - ch.r0) * u;
    if (e.stateT <= 0) {
      e.chalkR = ch.r1;
      if (Math.hypot(p.x - e.chalkX, p.y - e.chalkY) < ch.r1 + p.radius && p.invuln <= 0 && !p.dashActive) {
        game.threatHit(e.chalkX, e.chalkY, e.dmg * ch.dmgMul, null, true, 'chalk');
      }
      game.kinDisc(e.chalkX, e.chalkY, ch.r1, e.dmg * ch.dmgMul, null); // b59.156: the circle's detonation reaches the friend on his own radius
      spawnParticle(game, e.chalkX, e.chalkY, '#f4f6ff', 12, 120, 0.4);
      game.audio.play('shockwave');
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'whipWind') {
    // THE TAIL WHIP — the tail rises (0.5s, the crescent drawn around
    // the Warden's own body, aimed at where the player is). The read:
    // it swings — get OFF it.
    if (e.stateT <= 0) {
      e.state = 'whipSwing';
      e.stateT = CFG.warden.acts.whip.swing;
      game.audio.play('whipSwing'); // b59.114 (audit, FE): the swing CRACKS — the 0.4s 120° hazard used to swing in total silence
    }
    return;
  }

  if (e.state === 'whipSwing') {
    // the tail SWINGS through 180° (0.4s): one hit for the whole swing
    // (the i-frames would gate it anyway; the flag keeps the math clean).
    // A close-range arc — the tax for standing on top of the boss.
    const wh = CFG.warden.acts.whip;
    const u = 1 - Math.max(0, e.stateT) / wh.swing;
    e.whipCur = e.whipAng0 - wh.sweep / 2 + wh.sweep * u; // sweeps through the locked aim
    const d = Math.hypot(p.x - e.x, p.y - e.y);
    if (!e.whipHit && d < wh.r + p.radius) {
      const pa = Math.atan2(p.y - e.y, p.x - e.x);
      const da = Math.atan2(Math.sin(pa - e.whipCur), Math.cos(pa - e.whipCur));
      if (Math.abs(da) < wh.arc / 2 && p.invuln <= 0 && !p.dashActive) {
        e.whipHit = true;
        game.threatHit(p.x, p.y, e.dmg * wh.dmgMul, null, true, 'whip');
        game.addShake(6);
      }
    }
    { // b59.156: the tail's swing reaches the friend — his own radius, his own angle
      const k = p.kin;
      if (k && k.alive) {
        const kd = Math.hypot(k.x - e.x, k.y - e.y);
        if (kd < wh.r + k.radius) {
          const ka = Math.atan2(k.y - e.y, k.x - e.x);
          const da = Math.atan2(Math.sin(ka - e.whipCur), Math.cos(ka - e.whipCur));
          if (Math.abs(da) < wh.arc / 2) game.damageKin(e.dmg * wh.dmgMul, null);
        }
      }
    }
    if (e.stateT <= 0) {
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  if (e.state === 'carrier') {
    // THE CARRIER — the marked cell SWELLS (the infect countdown the
    // render reads). If the player SHOTS it, the move fizzles (the
    // counter worked). When the mark runs out the cell bursts.
    const cr = CFG.warden.acts.carrier;
    moveToward(e, p, e.speed * 0.4 * rest, dt);
    if (e.carrierCell) {
      if (e.carrierCell.infect > 0) e.carrierCell.infect -= dt;
      if (e.carrierCell.dead) { // defused by the player: no burst
        e.state = 'chase';
        e.stateT = restInterval(tempo, e.restMul);
        return;
      }
    }
    if (e.stateT <= 0) {
      const c = e.carrierCell;
      if (c && !c.dead) {
        const off = rand(0, TAU); // one shared rotation: a true radial, not six random shots
        for (let i = 0; i < cr.dartN; i++) {
          const a = (i / cr.dartN) * TAU + off;
          spawnEProj(game, c.x, c.y, a, { speed: cr.dartSpeed, dmg: e.dmg * cr.dartDmg, radius: cr.dartR, life: cr.dartLife, color: e.color, boss: true });
        }
        burst(game, c.x, c.y, e.color, 12, 130, 0.5);
        game.audio.play('carrierBurst'); // b59.114 (audit, FE): the mark running out must be HEARD — the consequence of the shoot-the-swell-or-eat-it choice
        if (Math.hypot(p.x - c.x, p.y - c.y) < cr.puffR + p.radius && p.invuln <= 0 && !p.dashActive) {
          game.threatHit(c.x, c.y, e.dmg * cr.puffDmg, null, true, 'carrier');
        }
        game.kinDisc(c.x, c.y, cr.puffR, e.dmg * cr.puffDmg, null); // b59.156: the cell's burst reaches the friend on his own radius
        c.infect = 0;
        c.dead = true; // the burst consumes the cell
        game.addShake(4);
      }
      e.carrierCell = null;
      e.state = 'chase';
      e.stateT = restInterval(tempo, e.restMul);
    }
    return;
  }

  e.state = 'chase';
  e.stateT = 1.5 * tempo;
}

// ---------------------------------------------------------------------------
// Player projectiles
// ---------------------------------------------------------------------------
export function makeProjectile(x, y, angle, s, crit) {
  return {
    x, y,
    vx: Math.cos(angle) * s.projSpeed,
    vy: Math.sin(angle) * s.projSpeed,
    radius: s.projRadius,
    baseRadius: s.projRadius, // b59.150 Long Barrel: the spawn size the growth ramps from
    dmg: s.damage,
    pierce: s.pierce,
    life: CFG.weapon.projLife,
    hit: new Set(),
    crit,
    homing: false,
    seeker: false,
    angle,
    color: crit ? '#fff6d0' : CFG.palette.proj,
    // Boomerang (b57): shots carry their own speed so the return leg can
    // steer home at a constant pace. (Seeker bolts exempt — they already
    // curve for a target.)
    speed: s.projSpeed,
    boomerang: s.boomerang ? 1 : 0,
    returning: false,
    travel: 0,
    // b59.146 apex fields: Rim Shot (one arena bounce), Shotgun (range cap),
    // Piercing (the per-creature strike ledger; homing only via the Seeker
    // synergy), Deep Cut (the travel extension counter), Chaos Jump (the
    // once-per-bolt leap flag), the friend's rounds (Marksman mark,
    // Shell Fire burst).
    arenaBounce: false, bounced: false, rangeCap: 0,
    pierceLedger: false, extN: 0, chaosUsed: false, fromFriend: false,
  };
}

export function updateProjectile(p, game, dt) {
  // Long Shot (b57, skill): every shot logs the distance it has flown —
  // kiting is a damage source, so the meter runs on all of them.
  p.travel += Math.hypot(p.vx, p.vy) * dt;
  // b59.150 Long Shot/Long Barrel apex: the round swells as it flies —
  // from its spawn size to 1 + CFG.range.grow at CFG.range.px of travel,
  // capped (a Boomerang return leg comes home as its biggest self).
  if (game.apex('range') === 'longbarrel')
    p.radius = p.baseRadius * (1 + CFG.range.grow * Math.min(1, p.travel / CFG.range.px));
  // b59.145 Split/Shotgun: the round dies at its own range (300px).
  if (p.rangeCap && p.travel >= p.rangeCap) p.dead = true;
  // Boomerang (b57): a shot that has flown 45% of its range turns home.
  // The return leg can still strike NEW enemies on the way in, and at
  // level 2 hits harder. Seeker bolts are exempt — they already curve for
  // a target. R59.1 (device: "the shot didn't return… it just hit the
  // warden twice — say the boomerang shot can't hit the same enemy
  // twice"): the hit ledger used to CLEAR at the turn, so against the
  // Warden — a body so big the shot always clips it — the return leg
  // re-struck the boss and never came home. Now the ledger persists: a
  // boomerang shot can't hit the same enemy twice.
  if (p.boomerang && !p.seeker && !p.returning) {
    // b59.31 Boomerang/Twist apex: shots turn home early (22.5% of range).
    if (p.travel >= p.speed * CFG.weapon.projLife * CFG.boomerang.turn * (game.apex('boomerang') === 'twist' ? 0.5 : 1)) {
      p.returning = true;
      p.life = 2.0; // plenty of time to come home
      p.color = '#fff6d0'; // the return leg reads as crit gold
      // b59.31 Boomerang/Hurricane apex: the return leg flies 50% faster.
      if (game.apex('boomerang') === 'hurricane') p.speed *= 1.5;
      // b59.31: max 10 — the return leg grows from ×1.5 (L1) to ×2.3 (L9);
      // the Return Fire apex doubles the whole return-leg table.
      if (game.player.stats.boomerang > 0)
        p.dmg *= (1.5 + 0.1 * (game.player.stats.boomerang - 1)) * (game.apex('boomerang') === 'returnfire' ? 2 : 1);
    }
  }
  if (p.returning) {
    const pl = game.player;
    const want = Math.atan2(pl.y - p.y, pl.x - p.x);
    let cur = Math.atan2(p.vy, p.vx);
    let d = want - cur;
    while (d > Math.PI) d -= TAU;
    while (d < -Math.PI) d += TAU;
    cur += clamp(d, -6.5 * dt, 6.5 * dt);
    p.vx = Math.cos(cur) * p.speed;
    p.vy = Math.sin(cur) * p.speed;
    // Arrived: the shot folds back into you.
    const dx = pl.x - p.x, dy = pl.y - p.y;
    if (dx * dx + dy * dy < (pl.radius + 8) * (pl.radius + 8)) p.dead = true;
  }
  if (p.homing || p.seeker) {
    // b59.31 Seeker/Lock On apex: homing bolts acquire at double range.
    let range = (p.seeker && game.apex('seeker') === 'lockon') ? 1200 : 600;
    // b59.146 Piercing (the Seeker synergy): when the shot homes, a body it
    // has already struck its full share of (Double Tap: its two) is skipped.
    // Deep Cut is travel-only now — it no longer widens the homing reach.
    let skip = null;
    if (p.pierceLedger) {
      const cap = game.apex('pierce') === 'doubletap' ? 2 : 1;
      skip = new Set();
      for (const en of game.enemies) {
        if (en.dead) continue;
        if ((p.hitN.get(en) || 0) >= cap) skip.add(en);
      }
    }
    const t = nearestEnemy(game, p.x, p.y, p.vx, p.vy, range, skip);
    if (t) {
      const want = angleTo(p.x, p.y, t.x, t.y);
      let cur = p.angle;
      // steer
      let d = want - cur;
      while (d > Math.PI) d -= TAU;
      while (d < -Math.PI) d += TAU;
      const turn = (p.seeker ? 4.5 : 2.2) * dt;
      cur += clamp(d, -turn, turn);
      p.angle = cur;
      const sp = p.seeker ? 300 : CFG.weapon.projSpeed;
      p.vx = Math.cos(cur) * sp;
      p.vy = Math.sin(cur) * sp;
    } else if (p.pierceLedger && p.hit.size > 0 && !p.chaosUsed && game.apex('seeker') === 'chaos') {
      // b59.146 Seeker/Chaos Jump: the homing missile has eaten its local
      // prey and found no fresh target in range — it leaps 300px to a
      // random bearing to keep hunting (once per bolt). A burst at each
      // end so the jump reads. (Needs the Piercing synergy to survive its
      // first hit; a plain bolt is spent on impact.) b59.155 (device:
      // "projectiles jumping around the warden"): GATED on the Chaos Jump
      // apex — ungated this fired on ANY base Seeker+Piercing bolt that
      // ran dry of targets, so early builds with no apexes had their bolts
      // teleporting around the boss.
      p.chaosUsed = true;
      const ox = p.x, oy = p.y;
      const a = rand(0, TAU);
      p.x += Math.cos(a) * 300;
      p.y += Math.sin(a) * 300;
      const ar = game.arena;
      if (ar) {
        const dx = p.x - ar.x, dy = p.y - ar.y;
        const d = Math.hypot(dx, dy);
        const max = ar.r - p.radius - 2;
        if (d > max) { p.x = ar.x + (dx / d) * max; p.y = ar.y + (dy / d) * max; }
      }
      // b59.155: the leap tell — a faint streak of slow sparks along the
      // arc (origin → destination) so the 300px blink reads as an
      // intentional hop, not a glitch. Small, quick, once per bolt.
      for (let i = 0; i <= 4; i++) {
        const f = i / 4;
        spawnParticle(game, ox + (p.x - ox) * f, oy + (p.y - oy) * f, p.color, 2, 40, 0.3);
      }
    }
  }
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  // b59.145 Split/Rim Shot: the arena rim is a wall that RETURNS — a shot
  // that reaches it reflects once (the bounce), then flies on as normal.
  if (p.arenaBounce && !p.bounced && game.arena) {
    const a = game.arena;
    const dx = p.x - a.x, dy = p.y - a.y;
    const d = Math.hypot(dx, dy);
    const max = a.r - p.radius;
    if (d > max) {
      const nx = dx / d, ny = dy / d;
      const dot = p.vx * nx + p.vy * ny;
      p.vx -= 2 * dot * nx; p.vy -= 2 * dot * ny;
      p.x = a.x + nx * max; p.y = a.y + ny * max;
      p.bounced = true;
    }
  }
  p.life -= dt;
}

// Pick the most-forward enemy within range (used by seekers/homing).
// b59.145: `skip` is the Piercing ledger — creatures a shot has already
// struck its full share of (Double Tap: its two).
export function nearestEnemy(game, x, y, vx, vy, range, skip) {
  let best = null, bestScore = -Infinity;
  const rr = range * range;
  for (let i = 0; i < game.enemies.length; i++) {
    const e = game.enemies[i];
    if (skip && skip.has(e)) continue;
    const dx = e.x - x, dy = e.y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 > rr) continue;
    // score by proximity (closer = higher) + slight alignment
    const s = -d2;
    if (s > bestScore) { bestScore = s; best = e; }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Enemy projectiles (spores)
// ---------------------------------------------------------------------------
export function makeEProj(x, y, angle, o) {
  return {
    x, y,
    vx: Math.cos(angle) * o.speed,
    vy: Math.sin(angle) * o.speed,
    radius: o.radius,
    dmg: o.dmg,
    life: o.life,
    color: o.color,
    angle,
    boss: !!o.boss, // Warden spores: forwarded to damagePlayer so the Warden's teeth pierce Hollow Light
    // b59.28 (FE acts): the act flags ride the shot — the glacier's shards
    // drop a chill patch where they die; the heron's bog-spore bursts on
    // landing. (The factory copies fields — a flag that isn't named here
    // silently vanishes.)
    frostShard: !!o.frostShard,
    spore: !!o.spore,
    gaze: !!o.gaze, // b59.38 (myth): the idol's bolt roots the player on a hit
    pursuit: !!o.pursuit, // b59.41: the cave's hunters — they turn toward you
  };
}
export function spawnEProj(game, x, y, angle, o) {
  if (game.enemyProjectiles.length > 260) return;
  game.enemyProjectiles.push(makeEProj(x, y, angle, o));
}
export function updateEProj(p, game, dt) {
  // b59.41 (the room-verbs): THE HUNTERS — a pursuit orb keeps its speed
  // but TURNS toward the player at a capped rate (2.4 rad/s): outrunnable
  // in a straight line, caught by a long wide kite — the arena rim is the
  // wall that makes the turn matter. (The 6s life fades a hunter you never
  // let in — the threat is real only while you're playing its game.)
  if (p.pursuit) {
    // b59.145 Friend/Taunt Cry: the hunters hunt the friend while the
    // shout runs (they turn at their capped rate, so the bait is real).
    const q = tauntTarget(game) || game.player;
    const dx = q.x - p.x, dy = q.y - p.y;
    if (dx * dx + dy * dy > 1) {
      const cs = Math.hypot(p.vx, p.vy) || 1;
      const sp = CFG.warden.acts.pursuit.speed;
      const ta = Math.atan2(dy, dx);
      const ca = Math.atan2(p.vy, p.vx);
      let da = ta - ca;
      while (da > Math.PI) da -= TAU;
      while (da < -Math.PI) da += TAU;
      const mt = CFG.warden.acts.pursuit.turn * dt;
      const na = ca + Math.max(-mt, Math.min(mt, da));
      p.vx = Math.cos(na) * sp;
      p.vy = Math.sin(na) * sp;
    }
  }
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.life -= dt;
  // b59.166 (player, device on the space Warden: "it shouldn't suck the
  // wardens own projectiles or attacks"): the well does NOT bend the
  // Warden's own shots — a gravity well that drags its caster's teeth
  // back into itself read as the star eating its own attacks. The pull is
  // still witnessed: by the player (game.js) and the un-locked motes
  // (updateMote below), which is the witness the b59.25 design asked for.
}

// ---------------------------------------------------------------------------
// Light-motes (xp)
// ---------------------------------------------------------------------------
export function makeMote(x, y, value, color) {
  return {
    x, y,
    vx: rand(-30, 30), vy: rand(-30, 30),
    value,
    radius: value >= 4 ? 6 : 4,
    color: color || CFG.palette.mote,
    bob: rand(0, TAU),
  };
}
export function updateMote(m, game, dt) {
  const p = game.player;
  // b59.51 (player: "only one can pick up motes"): the echo is a
  // first-class body with its OWN magnet and its own belly. A mote commits
  // to the NEAREST body that catches it and homes there (the R38 rule still
  // holds: a pull that started is a pull that finishes).
  const ec = p.echo;
  const dP = Math.hypot(p.x - m.x, p.y - m.y);
  const dE = (ec && ec.alive) ? Math.hypot(ec.x - m.x, ec.y - m.y) : Infinity;
  let tx = p.x, ty = p.y;
  if (dE < dP) { tx = ec.x; ty = ec.y; }
  const dx = tx - m.x, dy = ty - m.y;
  const d = Math.hypot(dx, dy) || 1;
  const magnet = p.stats.magnet;
  if (m.locked) {
    // A pull that started is a pull that finishes (R38 playtest): once the
    // magnet catches a mote it commits — the mote homes at a FIXED speed,
    // faster than any sustained movement, so a started pull always collects.
    // Damping below is skipped for locked motes (it ran after the overwrite
    // before, making the "fixed" speed frame-rate dependent: 259-306 px/s
    // across 30-144fps — QA R38), and locked motes are exempt from the
    // distance cull (game.js cleanup), so even a dash-kiter can't drop one.
    m.vx = (dx / d) * CFG.xp.magnetLockSpeed;
    m.vy = (dy / d) * CFG.xp.magnetLockSpeed;
  } else {
    if (dP < magnet || dE < magnet) {
      m.locked = true;
      const dd = d; // distance to the catching body (the nearer one)
      const pull = CFG.xp.magnetPull * (1 - dd / magnet) + 200;
      m.vx += (dx / dd) * pull * dt;
      m.vy += (dy / dd) * pull * dt;
    }
    // damping so they don't rocket
    m.vx *= Math.pow(0.9, dt * 60);
    m.vy *= Math.pow(0.9, dt * 60);
  }
  // b59.25 (FE): THE STAR FALLS — the room leans: un-locked motes drift
  // toward the well (the pull WITNESSED before it touches the player;
  // their damping caps the lean at ~0.15× the force — a drift, not a
  // rocket).
  const ws = game.wellSource;
  if (!m.locked && ws) {
    const R = game.arena ? game.arena.r * 2 : CFG.warden.acts.well.radius; // b59.139: the well spans the room
    const dx = ws.x - m.x, dy = ws.y - m.y;
    const d = Math.hypot(dx, dy);
    if (d > 1 && d < R) {
      const f = CFG.warden.acts.well.moteForce * (1 - 0.6 * (d / R)) * (ws.wellAmt || 0); // b59.139: flattened falloff
      m.vx += (dx / d) * f * dt;
      m.vy += (dy / d) * f * dt;
    }
  }
  m.x += m.vx * dt;
  m.y += m.vy * dt;
  m.bob += dt * 6;

  if (d < p.radius + m.radius + 3) {
    m.dead = true;
    game.gainXp(m.value);
    game.gainGlow(CFG.glow.gainMote); // eating light feeds the glow
    // b59.169 (player rework): the RED MOTE — it knits on pickup (the
    // level's HP, whatever the mote's worth) and its XP already landed
    // (the gainXp above ran the value). A plain mote never knits.
    // b59.51 (player): the body that EATS is the body that MENDS — the
    // echo's light knits the echo (dE is Infinity when the echo is down).
    if (m.hp) {
      const mh = game.hpMoteHeal();
      const hb = (ec && dE < dP) ? ec : p;
      if (mh > 0 && hb.hp > 0 && hb.hp < hb.maxHp) {
        hb.hp = Math.min(hb.maxHp, hb.hp + mh);
        spawnParticle(game, hb.x, hb.y, '#ff8a8a', 3, 50, 0.4); // the red tick marks the knit
      }
    }
    spawnParticle(game, m.x, m.y, m.color, 1, 30, 0.3);
    // Motes still collect during THE DEEP OFFERS (pending level-ups queue
    // behind the moment) — but the pickup blip is sonic clutter over the
    // deep's theatrical swell, so it stays silent there (R37 QA N5).
    if (game.mode !== 'deepchoice') game.audio.play('pick');
  }
}

// ---------------------------------------------------------------------------
// Particles
// ---------------------------------------------------------------------------
export function spawnParticle(game, x, y, color, size, speed, life, angle, spread, tag) {
  if (game.particles.length >= CFG.fx.maxParticles) return;
  const a = angle !== undefined ? angle + rand(-spread, spread) : rand(0, TAU);
  const sp = rand(0.3, 1) * speed;
  const pt = {
    x, y,
    vx: Math.cos(a) * sp,
    vy: Math.sin(a) * sp,
    life, maxLife: life,
    size,
    color,
    drag: 0.86,
  };
  if (tag) pt.tag = tag; // b59.149m: lets a source cap its own live count (Emberwake)
  game.particles.push(pt);
}

export function burst(game, x, y, color, n, speed, life) {
  for (let i = 0; i < n; i++) spawnParticle(game, x, y, color, rand(1.5, 4), speed, life || 0.5);
}

export function updateParticle(pt, dt) {
  pt.x += pt.vx * dt;
  pt.y += pt.vy * dt;
  const d = Math.pow(pt.drag, dt * 60);
  pt.vx *= d;
  pt.vy *= d;
  pt.life -= dt;
}
