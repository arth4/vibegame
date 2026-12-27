// entities.js — pure data + update logic for creatures, projectiles, motes,
// particles. No DOM/canvas here so the whole simulation runs headless in Node.

import { TAU, rand, chance, dist, angleTo, damp, clamp } from './util.js';
import { CFG } from './config.js';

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
  let a = rng() * Math.PI;
  for (let i = 0; i < 8 && live.some((c) => angLineDiff(a, c.ang) < s.minAngle); i++) a = rng() * Math.PI;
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

  // Gravity Well (b57): a fresh well under your feet slows the swarm
  // (the Warden doesn't care). Computed once so every AI path wears it.
  let speedMul = 1;
  if (!e.boss && game.wells) {
    for (const w of game.wells) {
      const dx = e.x - w.x, dy = e.y - w.y;
      if (dx * dx + dy * dy < w.r * w.r) { speedMul = 1 - w.slow; break; }
    }
  }

  const p = game.player;
  const ang = angleTo(e.x, e.y, p.x, p.y);
  e.angle = ang;

  // R48: the lost-sight drift is gone with the dim — every enemy, in every
  // state of the light, chases what it can see, which is you.

  // b59.26 (FE): THE BALL CLOSES — this fish is in the ring: it swims out
  // to the ring from wherever the shoal turn caught it, then RIDES it in,
  // orbiting the locked centre. The school holds its formation (knockback
  // aside, the current owns the fish) — a bait ball is a cohesive thing.
  // The fish stays a NORMAL damageable enemy: shooting the wall is a
  // visible wrong answer, and a shot fish simply thins the ring. If the
  // ring's source is gone (the Warden died mid-ball), the flag is cleared
  // right here — the fish rejoin the school and the cull resumes.
  if (e.ball) {
    const w = game.ballSource;
    if (!w || w.state === 'ballLoop') { if (e.ball.rs) e.radius = e.ball.rs; e.ball = null; } // the ring is gone: back to the school, back to its own size
    else {
      e.ball.a += dt * 0.7 * (e.ball.w || 1); // the slow orbit (fish in a school don't spin) — at its own pace
      if (e.ball.r == null) e.ball.r = Math.hypot(e.x - w.ballX, e.y - w.ballY); // join from where the fish is
      const ringR = w.ballR * (0.94 + 0.06 * Math.sin(e.t * 2 + e.seed)); // the organic wobble (a band, not a line)
      e.ball.r = damp(e.ball.r, ringR, 5, dt); // the swim to the ring, then the ride in as it closes
      e.x = w.ballX + Math.cos(e.ball.a) * e.ball.r;
      e.y = w.ballY + Math.sin(e.ball.a) * e.ball.r;
      e.angle = e.ball.a + Math.PI / 2; // face along the school
      return;
    }
  }

  switch (e.kind) {
    case 'mote':
    case 'husk':
      moveToward(e, p, e.speed * speedMul, dt);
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
      const d = dist(e.x, e.y, p.x, p.y);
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
        moveToward(e, p, e.speed * speedMul, dt, a);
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

function moveToward(e, p, speed, dt, aOverride) {
  const a = aOverride !== undefined ? aOverride : angleTo(e.x, e.y, p.x, p.y);
  e.x += Math.cos(a) * speed * dt;
  e.y += Math.sin(a) * speed * dt;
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
  const tw = CFG.themes.worlds[game.theme] || {};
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

// --- Warden boss: telegraphed, readable patterns --------------------------
// R48: the BLIND WARDEN is gone with the dim. The old "hunts by light" state
// (orbit the last-sighted spot, spore the orbit centre, the swallow-blend,
// the search trickle) was the source of the player's "weird Warden / nova
// from a separate spot" reports — a whole hidden sub-fight a first-time
// player could never see. The Warden now sees you in every state of the
// light and runs the same chase/verb state machine, always.
function updateWarden(e, game, dt, ang) {
  e.stateT -= dt;
  const p = game.player;
  // R59.19: the PHASE SPINE — the current phase's tempo multiplies every
  // "back to chase" interval (phase 0 = 1.0 = the pre-b59.19 values), and
  // restT (the post-shift breath, set by game.damageEnemy on a phase
  // crossing) halves its movement for the beat — the fight exhales, then
  // hunts harder.
  if (e.restT > 0) e.restT -= dt;
  const tiers = CFG.warden.phases.tiers;
  const tier = tiers[Math.min(e.phase || 0, tiers.length - 1)];
  const tempo = tier ? tier.tempo : 1;
  const rest = e.restT > 0 ? 0.5 : 1;

  if (e.state === 'enter') {
    moveToward(e, p, e.speed * rest, dt);
    if (dist(e.x, e.y, p.x, p.y) < 360 || e.stateT < 0) { e.state = 'chase'; e.stateT = rand(1.5, 2.5) * tempo; }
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
    moveToward(e, p, e.speed * (far ? 2.8 : 1) * rest, dt);
    if (e.stateT <= 0) {
      // Verb pool by archetype: A1 = the base Warden; A2 adds shockwave; A3
      // adds phase. R58.8 (FE variety pass: "the moveset is world-invariant
      // — one choreography in 20 bodies"): the base weights are the old
      // chains EXACTLY (A1 charge .40 / radial .30 / summon .30; A2 .30/.25/
      // .20/.25; A3 phase .15 / charge .25 / radial .20 / shock .20 / summon
      // .20), but each world's tune.verbs multiplies the verbs its character
      // owns — the Tempest charges, the Open Water summons the shoal, the
      // Foundry slams, the peppermint spins — then the roll normalizes.
      // Same machine, twenty accents.
      const tw = CFG.themes.worlds[game.theme] || CFG.themes.neonEnv;
      const acc = (tw && tw.tune && tw.tune.verbs) || {};
      const W = e.arch >= 3
        ? { phase: 0.15, charge: 0.25, radial: 0.20, shock: 0.20, summon: 0.20 }
        : e.arch === 2
          ? { charge: 0.30, radial: 0.25, shock: 0.20, summon: 0.25 }
          : { charge: 0.40, radial: 0.30, summon: 0.30 };
      // R59.20 (FE theme acts): the world's named verbs join the pool at
      // their phase — the same weighted mechanism the accents use.
      const acts = wardenActs(game);
      for (const key in acts) {
        const a = acts[key];
        if (a && !a.twist && (e.phase || 0) >= +key && W[a.verb] === undefined && CFG.warden.acts[a.verb]) {
          W[a.verb] = CFG.warden.acts[a.verb].weight;
        }
      }
      let sum = 0;
      for (const k in W) sum += W[k] * (acc[k] || 1);
      let r = Math.random() * sum;
      for (const k in W) {
        r -= W[k] * (acc[k] || 1);
        if (r > 0) continue;
        if (k === 'charge') {
          // R59.20: the Spoon's ladle — set at the READ so the windup can
          // wear it (longer telegraph; the body widens when the charge starts).
          e.scoop = actAvailable(game, e, 'charge', 'scoop');
          e.state = 'telegraph';
          e.stateT = e.scoop ? CFG.warden.acts.scoop.telegraph : 0.7;
        }
        else if (k === 'radial') { e.state = 'radial'; e.stateT = 0.2; }
        else if (k === 'shock') { e.state = 'shockwave'; e.stateT = CFG.warden.shockwave.telegraph; game.audio.play('shockwaveTelegraph'); }
        else if (k === 'summon') { e.state = 'summon'; e.stateT = 0.3; }
        else if (k === 'strike') {
          // R59.20: the Tempest CALLS THE WEATHER — a channel through the
          // player's LAST position at a random angle; the 0.8s windup is the
          // CROSS window. The first verb that rewards position history.
          e.state = 'strike'; e.stateT = CFG.warden.acts.strike.windup;
          e.strikeX = p.x; e.strikeY = p.y;
          e.strikeAng = rand(0, TAU);
          game.audio.play('shockwaveTelegraph');
        }
        else if (k === 'well') {
          // b59.25 (FE act): THE STAR FALLS — the red giant doesn't lunge,
          // it COLLAPSES. Swell (the tell) → hold (the room leans) →
          // collapse (the implosion, the snap-back breath). The pull
          // scales with e.wellAmt, so it ramps in over the tell.
          e.state = 'wellSwell';
          e.stateT = CFG.warden.acts.well.swell;
          e.wellAmt = 0;
        }
        else if (k === 'ball') {
          // b59.26 (FE act): THE BALL CLOSES — a closing boundary made of
          // bodies. The centre locks ONCE, at the tell, on where the
          // player WAS — it never re-centers (a ring that follows is a
          // gotcha). The tell IS the Warden: the shark's loop, no marker.
          const b = CFG.warden.acts.ball;
          e.state = 'ballLoop';
          e.stateT = b.loop;
          e.ballX = p.x; e.ballY = p.y; // the locked centre (the player's spot at the tell)
          e.loopAng0 = Math.atan2(e.y - p.y, e.x - p.x); // the shark's angle about the centre
          e.loopT = 0;
          e.loopR0 = Math.max(60, Math.hypot(e.x - p.x, e.y - p.y)); // ease from where the shark IS
          e.ballR = b.r0;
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
          e.stompX = p.x; e.stompY = p.y; // locks at windup START — the aim-lock grammar, never at impact
          e.stompAng = stompAngle(game);   // no two live cracks run parallel
          e.stompJag = game.crackJag();
          game.audio.play('stompLift');
        }
        else { e.state = 'phase'; e.stateT = CFG.warden.phase.duration; game.audio.play('phase'); }
        break;
      }
    }
    return;
  }

  if (e.state === 'telegraph') {
    // slow, wind up the charge
    if (e.stateT <= 0) {
      e.state = 'charge';
      e.stateT = 0.55;
      e.charge = angleTo(e.x, e.y, p.x, p.y);
      if (e.scoop) { // R59.20: the ladle WIDENS — body and hitbox grow together
        if (!e.radius0) e.radius0 = e.radius;
        e.radius = e.radius0 * CFG.warden.acts.scoop.radiusMul;
      }
    }
    return;
  }

  if (e.state === 'charge') {
    const cs = e.scoop ? CFG.warden.acts.scoop.speedMul : 1; // R59.20: the scoop is a SLOW sweep
    e.x += Math.cos(e.charge) * CFG.warden.chargeSpeed * cs * dt;
    e.y += Math.sin(e.charge) * CFG.warden.chargeSpeed * cs * dt;
    if (chance(dt * 40)) spawnParticle(game, e.x, e.y, e.color, 2, 40, 0.5);
    if (e.stateT <= 0) {
      if (e.scoop && e.radius0) { e.radius = e.radius0; e.scoop = false; }
      e.state = 'chase'; e.stateT = rand(1.4, 2.4) * tempo;
    }
    return;
  }

  if (e.state === 'radial') {
    // burst ring of spores
    const n = CFG.warden.radialShots;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      spawnEProj(game, e.x, e.y, a, { speed: 150, dmg: e.dmg, radius: 7, life: 3.2, color: '#ff8a8a', boss: true });
    }
    game.audio.play('boss');
    game.addShake(8);
    e.state = 'chase';
    e.stateT = rand(1.8, 2.8) * tempo;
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
        const s = makeEnemy('husk', e.x + Math.cos(a) * rr, e.y + Math.sin(a) * rr, game.depthScale.hp);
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
      e.stateT = rand(2, 3) * tempo;
      return;
    }
    const n = CFG.warden.summon;
    const p = game.player;
    const base = CFG.creatures.mote.speed;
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
      const me = makeEnemy('mote', ex, ey, game.depthScale.hp);
      me.speed = base * rand(0.55, 1.5);              // varied speed → they disperse
      me.kbx = ox * rand(90, 210); me.kby = oy * rand(90, 210); // outward burst (decays)
      game.enemies.push(me);
    }
    game.audio.play('boss');
    e.state = 'chase';
    e.stateT = rand(2, 3) * tempo;
    return;
  }

  if (e.state === 'shockwave') {
    // A2+ "don't be HERE": it stops moving (a readable wind-up), then fires the
    // expanding ground ring. The ring itself is a single game field, ticked in
    // game.updateShockwave — only one boss exists at a time.
    if (e.stateT <= 0) {
      game.shockwave = { x: e.x, y: e.y, r: 0, max: CFG.warden.shockwave.radius, speed: CFG.warden.shockwave.speed, hit: false };
      game.audio.play('shockwave');
      game.addShake(6);
      e.state = 'chase';
      e.stateT = rand(1.6, 2.6) * tempo;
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
      const dx = pl.x - e.strikeX, dy = pl.y - e.strikeY;
      const nx = -Math.sin(e.strikeAng), ny = Math.cos(e.strikeAng); // the line's normal
      if (Math.abs(dx * nx + dy * ny) < pl.radius + st.width / 2 && pl.invuln <= 0 && !pl.dashActive) {
        game.damagePlayer(e.dmg * st.dmgMul, null, true, 'strike'); // rides the Warden's tier dmg
      }
      game.audio.play('shockwave');
      game.addShake(10);
      game.strikeFX = { x: e.strikeX, y: e.strikeY, ang: e.strikeAng, t: 0.18, seed: rand(0, 1e6) }; // R59.20 FE fold: the impact is LIGHTNING (white-blue), not red
      for (let i = -6; i <= 6; i++) { // the bolt's afterglow down the channel
        spawnParticle(game, e.strikeX + Math.cos(e.strikeAng) * i * 70, e.strikeY + Math.sin(e.strikeAng) * i * 70, '#dff4ff', 2, 70, 0.4);
      }
      e.state = 'chase';
      e.stateT = rand(1.6, 2.4) * tempo;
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
      e.state = 'chase';
      e.stateT = rand(1.6, 2.6) * tempo;
    }
    return;
  }

  if (e.state === 'ballLoop') {
    // b59.26 (FE): the tell IS the Warden — the shark accelerates and
    // makes a tight loop around the locked centre (no marker, no drawn
    // circle: the shark IS the announcement, the way a real one stirs a
    // school before the ball forms).
    const b = CFG.warden.acts.ball;
    e.loopT += dt / b.loop;
    const u = Math.min(1, e.loopT);
    const lr = e.loopR0 + (b.loopR - e.loopR0) * Math.min(1, e.loopT / 0.17); // ease onto the loop (no snap)
    const a = e.loopAng0 + u * Math.PI * 1.9; // ~a full lap
    e.x = e.ballX + Math.cos(a) * lr;
    e.y = e.ballY + Math.sin(a) * lr;
    e.angle = a + Math.PI / 2; // face along the loop
    if (e.stateT <= 0) {
      // the shoal turns: the field's OWN sardines join the ring (recycled
      // live enemies — still damageable, still counted; the wall you can
      // shoot is a visible wrong answer, not a mechanic). b59.26 AC fold
      // (the ring reads SCHOOL, not symbol): sardines (the pointed-head
      // form) first, dart-sparkles only as fill; a real school is ragged —
      // varied sizes, varied pace, uneven spacing.
      e.state = 'ballClose';
      e.stateT = b.close;
      e.ballR = b.r0;
      let n = 0;
      for (const pass of ['mote', 'dart']) {
        for (const m of game.enemies) {
          if (n >= b.fish) break;
          if (m.boss || m.dead || m === e) continue;
          if (m.kind !== pass) continue;
          // QA MAJOR (b59.26): the angle is the fish's ACTUAL bearing about
          // the centre, not a roll — with a random angle the join frame
          // re-placed every fish at (its radius, a random angle): a
          // one-frame teleport up to 2d px. Actual bearing + the radius
          // ease = the swim, from wherever the shoal turn caught it.
          m.ball = { a: Math.atan2(m.y - e.ballY, m.x - e.ballX), w: rand(0.8, 1.2) }; // varied pace: the spacing breathes
          m.ball.rs = m.radius;                            // the school is ragged: size variance
          m.radius = m.radius * rand(0.85, 1.2);
          n++;
        }
      }
    }
    return;
  }

  if (e.state === 'ballClose') {
    // b59.26 (FE): the ring swims inward — the fish's inward motion IS
    // the clock. The centre never moves; the shark drifts in slow and
    // throws nothing — the ring is the verb, one thing at a time.
    const b = CFG.warden.acts.ball;
    const u = 1 - e.stateT / b.close;
    e.ballR = b.r0 + (b.r1 - b.r0) * u;
    moveToward(e, { x: e.ballX, y: e.ballY }, e.speed * 0.15 * rest, dt);
    if (e.stateT <= 0) {
      // the compression: ONE hit, statues' budget (1.2×), to anyone inside
      // the packed ball — applied by the act, never per-fish stacking.
      e.state = 'ballPack';
      e.stateT = b.pack;
      const d = Math.hypot(p.x - e.ballX, p.y - e.ballY);
      if (d < b.r1 + p.radius && p.invuln <= 0 && !p.dashActive) {
        game.damagePlayer(e.dmg * b.hitMul, null, true, 'ball');
      }
      game.audio.play('shockwave'); // the muffled underwater thump — not a hit sound
      game.addShake(5);
    }
    return;
  }

  if (e.state === 'ballPack') {
    // b59.26 (FE): the pack — the school compresses into a dense ball
    // (the spectacle beat, the ocean's postcard image), then DISPERSES
    // back into the normal pool. The ball is a moment, not a relic.
    const b = CFG.warden.acts.ball;
    const u = 1 - e.stateT / b.pack;
    e.ballR = b.r1 * (1 - 0.5 * u); // packing tight
    moveToward(e, { x: e.ballX, y: e.ballY }, e.speed * 0.15 * rest, dt);
    if (e.stateT <= 0) {
      for (const m of game.enemies) {
        if (!m.ball || m.dead) continue;
        const a = Math.atan2(m.y - e.ballY, m.x - e.ballX);
        m.kbx = Math.cos(a) * rand(120, 220); // the disperse: scatter outward
        m.kby = Math.sin(a) * rand(120, 220);
        m.radius = m.ball.rs || m.radius; // back to its own size
        m.ball = null;
      }
      e.ballR = 0;
      e.state = 'chase';
      e.stateT = rand(1.8, 2.8) * tempo;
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
      // the STOMP: the mass lands on the point. The ring (the shock
      // verb's look and budget, one-shot) is the DELIVERY; the crack at
      // the locked point is the VERB.
      e.x = e.stompX; e.y = e.stompY;
      game.shockwave = { x: e.stompX, y: e.stompY, r: 0, max: CFG.warden.shockwave.radius, speed: CFG.warden.shockwave.speed, hit: false };
      game.addCrack(e.stompX, e.stompY, e.stompAng, e.stompJag);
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
    // nothing (the ring was the verb's delivery — one thing at a time).
    moveToward(e, p, e.speed * 0.3 * rest, dt);
    if (e.stateT <= 0) { e.state = 'chase'; e.stateT = rand(1.6, 2.6) * tempo; }
    return;
  }

  if (e.state === 'phase') {
    // A3: untargetable for a moment (see game.js projectile/aim skips). It
    // drifts at 0.4x toward the player rather than freezing — a frozen
    // untargetable boss reads as a bug, a drifting one reads as evading.
    moveToward(e, p, e.speed * 0.4 * rest, dt);
    if (e.stateT <= 0) { e.state = 'chase'; e.stateT = rand(1.4, 2.4) * tempo; }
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
  };
}

export function updateProjectile(p, game, dt) {
  // Long Shot (b57, skill): every shot logs the distance it has flown —
  // kiting is a damage source, so the meter runs on all of them.
  p.travel += Math.hypot(p.vx, p.vy) * dt;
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
    if (p.travel >= p.speed * CFG.weapon.projLife * CFG.boomerang.turn) {
      p.returning = true;
      p.life = 2.0; // plenty of time to come home
      p.color = '#fff6d0'; // the return leg reads as crit gold
      if (game.player.stats.boomerang > 1) p.dmg *= CFG.boomerang.boost;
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
    const t = nearestEnemy(game, p.x, p.y, p.vx, p.vy, 600);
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
    }
  }
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.life -= dt;
}

// Pick the most-forward enemy within range (used by seekers/homing).
export function nearestEnemy(game, x, y, vx, vy, range) {
  let best = null, bestScore = -Infinity;
  const rr = range * range;
  for (let i = 0; i < game.enemies.length; i++) {
    const e = game.enemies[i];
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
  };
}
export function spawnEProj(game, x, y, angle, o) {
  if (game.enemyProjectiles.length > 260) return;
  game.enemyProjectiles.push(makeEProj(x, y, angle, o));
}
export function updateEProj(p, game, dt) {
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.life -= dt;
  // b59.25 (FE): THE STAR FALLS — the well bends the room's stray shots
  // too, so the pull is WITNESSED by everything in the frame.
  const w = game.wellSource;
  if (w) {
    const R = CFG.warden.acts.well.radius;
    const dx = w.x - p.x, dy = w.y - p.y;
    const d = Math.hypot(dx, dy);
    if (d > 1 && d < R) {
      const f = CFG.warden.acts.well.projForce * (1 - d / R) * (w.wellAmt || 0);
      p.vx += (dx / d) * f * dt;
      p.vy += (dy / d) * f * dt;
    }
  }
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
  const dx = p.x - m.x, dy = p.y - m.y;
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
    if (d < magnet) {
      m.locked = true;
      const pull = CFG.xp.magnetPull * (1 - d / magnet) + 200;
      m.vx += (dx / d) * pull * dt;
      m.vy += (dy / d) * pull * dt;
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
    const R = CFG.warden.acts.well.radius;
    const dx = ws.x - m.x, dy = ws.y - m.y;
    const d = Math.hypot(dx, dy);
    if (d > 1 && d < R) {
      const f = CFG.warden.acts.well.moteForce * (1 - d / R) * (ws.wellAmt || 0);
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
export function spawnParticle(game, x, y, color, size, speed, life, angle, spread) {
  if (game.particles.length >= CFG.fx.maxParticles) return;
  const a = angle !== undefined ? angle + rand(-spread, spread) : rand(0, TAU);
  const sp = rand(0.3, 1) * speed;
  game.particles.push({
    x, y,
    vx: Math.cos(a) * sp,
    vy: Math.sin(a) * sp,
    life, maxLife: life,
    size,
    color,
    drag: 0.86,
  });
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
