// entities.js — pure data + update logic for creatures, projectiles, motes,
// particles. No DOM/canvas here so the whole simulation runs headless in Node.

import { TAU, rand, chance, dist, angleTo, damp, clamp } from './util.js';
import { CFG } from './config.js';

// ---------------------------------------------------------------------------
// Enemies
// ---------------------------------------------------------------------------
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
    contactCd: 0,   // cooldown before this enemy can hurt the player again
    kbx: 0, kby: 0, // knockback velocity (from dashing through)
    t: rand(0, 6),  // personal clock for wobble/animation
    angle: 0,       // facing, for rendering
    seed: rand(0, TAU),
    // ranged / boss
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

  const p = game.player;
  const ang = angleTo(e.x, e.y, p.x, p.y);
  e.angle = ang;

  // R48: the lost-sight drift is gone with the dim — every enemy, in every
  // state of the light, chases what it can see, which is you.

  switch (e.kind) {
    case 'mote':
    case 'husk':
      moveToward(e, p, e.speed, dt);
      break;
    case 'dart': {
      // fast + slightly weaving
      const wob = Math.sin(e.t * 6 + e.seed) * 0.6;
      const a = ang + wob;
      e.x += Math.cos(a) * e.speed * dt;
      e.y += Math.sin(a) * e.speed * dt;
      break;
    }
    case 'spitter': {
      const d = dist(e.x, e.y, p.x, p.y);
      const want = 250;
      let a = ang;
      if (d < want - 30) a = ang + Math.PI;      // too close, back off
      else if (d > want + 40) a = ang;            // far, approach
      else a = ang + Math.PI / 2 * Math.sign(Math.sin(e.t * 2 + e.seed)); // strafe
      moveToward(e, p, e.speed, dt, a);
      e.fireCd -= dt;
      if (e.fireCd <= 0 && d < 520) {
        e.fireCd = 1.8;
        spawnEProj(game, e.x, e.y, ang, { speed: 190, dmg: e.dmg, radius: 6, life: 3, color: e.color });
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

  if (e.state === 'enter') {
    moveToward(e, p, e.speed, dt);
    if (dist(e.x, e.y, p.x, p.y) < 360 || e.stateT < 0) { e.state = 'chase'; e.stateT = rand(1.5, 2.5); }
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
    moveToward(e, p, e.speed * (far ? 2.8 : 1), dt);
    if (e.stateT <= 0) {
      // Verb pool by archetype: A1 = today's Warden; A2 adds shockwave; A3 adds
      // phase. Weights per arch: A2 0.30/0.25/0.20/0.25,
      // A3 0.25/0.20/0.15/0.20/0.20 (charge/radial/phase/shockwave/summon).
      const roll = Math.random();
      if (e.arch >= 3) {
        if (roll < 0.15) { e.state = 'phase'; e.stateT = CFG.warden.phase.duration; game.audio.play('phase'); }
        else if (roll < 0.40) { e.state = 'telegraph'; e.stateT = 0.7; }
        else if (roll < 0.60) { e.state = 'radial'; e.stateT = 0.2; }
        else if (roll < 0.80) { e.state = 'shockwave'; e.stateT = CFG.warden.shockwave.telegraph; game.audio.play('shockwaveTelegraph'); }
        else { e.state = 'summon'; e.stateT = 0.3; }
      } else if (e.arch === 2) {
        if (roll < 0.30) { e.state = 'telegraph'; e.stateT = 0.7; }
        else if (roll < 0.55) { e.state = 'radial'; e.stateT = 0.2; }
        else if (roll < 0.75) { e.state = 'shockwave'; e.stateT = CFG.warden.shockwave.telegraph; game.audio.play('shockwaveTelegraph'); }
        else { e.state = 'summon'; e.stateT = 0.3; }
      } else {
        if (roll < 0.4) { e.state = 'telegraph'; e.stateT = 0.7; }
        else if (roll < 0.7) { e.state = 'radial'; e.stateT = 0.2; }
        else { e.state = 'summon'; e.stateT = 0.3; }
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
    }
    return;
  }

  if (e.state === 'charge') {
    e.x += Math.cos(e.charge) * CFG.warden.chargeSpeed * dt;
    e.y += Math.sin(e.charge) * CFG.warden.chargeSpeed * dt;
    if (chance(dt * 40)) spawnParticle(game, e.x, e.y, e.color, 2, 40, 0.5);
    if (e.stateT <= 0) { e.state = 'chase'; e.stateT = rand(1.4, 2.4); }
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
    e.stateT = rand(1.8, 2.8);
    return;
  }

  if (e.state === 'summon') {
    const n = CFG.warden.summon;
    const p = game.player;
    for (let i = 0; i < n; i++) {
      if (game.enemies.length >= CFG.spawn.maxConcurrent) break; // the cap is the cap
      // some drop near the player so you can't simply run and hide
      if (Math.random() < CFG.warden.summonAtPlayer) {
        const pa = rand(0, TAU), pr = rand(90, 190);
        game.enemies.push(makeEnemy('mote', p.x + Math.cos(pa) * pr, p.y + Math.sin(pa) * pr, game.depthScale.hp));
      } else {
        const a = (i / n) * TAU;
        game.enemies.push(makeEnemy('mote', e.x + Math.cos(a) * 60, e.y + Math.sin(a) * 60, game.depthScale.hp));
      }
    }
    game.audio.play('boss');
    e.state = 'chase';
    e.stateT = rand(2, 3);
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
      e.stateT = rand(1.6, 2.6);
    }
    return;
  }

  if (e.state === 'phase') {
    // A3: untargetable for a moment (see game.js projectile/aim skips). It
    // drifts at 0.4x toward the player rather than freezing — a frozen
    // untargetable boss reads as a bug, a drifting one reads as evading.
    moveToward(e, p, e.speed * 0.4, dt);
    if (e.stateT <= 0) { e.state = 'chase'; e.stateT = rand(1.4, 2.4); }
    return;
  }

  e.state = 'chase';
  e.stateT = 1.5;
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
  };
}

export function updateProjectile(p, game, dt) {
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
