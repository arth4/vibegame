// game.js — the Game class: owns all simulation state and the update loop.
// No DOM / canvas / localStorage here. It is fully driven by:
//   - this.input  (plain object the host mutates each frame)
//   - this.audio  (injected; no-op default so Node can run it)
//   - this.emit() (events the UI subscribes to: levelup, gameover, depth, boss)

import { CFG } from './config.js';
import { clamp, rand, choice, chance, dist, dist2, angleTo, TAU, damp } from './util.js';
import {
  updateEnemy, makeProjectile, updateProjectile,
  updateEProj, updateMote, updateParticle, burst, spawnParticle,
} from './entities.js';
import { makeDirector, directorUpdate, depthScale } from './director.js';
import { rollOptions, applyMutation, MUTATIONS, DEEP_CARDS } from './mutations.js';

const NOOP = { play() {}, setIntensity() {}, setDim() {}, startMusic() {}, stopMusic() {}, muted: false };

// beaconTint reads every held card for build identity — the deep's three are
// rule-inversions too and must telegraph like the pool's (looked up once, not
// per frame: the old pool-only find() returned undefined for them and threw
// on `c.hue`, freezing the render loop the moment a deep card was held).
const ALL_CARDS = [...MUTATIONS, ...DEEP_CARDS];

export class Game {
  constructor(opts = {}) {
    this.audio = opts.audio || NOOP;
    this.input = opts.input || {
      up: false, down: false, left: false, right: false,
      dash: false, pause: false, mute: false, start: false,
    };
    this._cbs = {};
    this.viewW = 1280;
    this.viewH = 720;
    this.viewScale = 1; // vs passed to setCamera: world units per CSS px
    this.spawnRadius = Math.hypot(this.viewW, this.viewH) / 2 + 80;
    this.cullR = this.spawnRadius + 240; // enemies/motes beyond this stop simulating
    this.best = 0;
    this.holdOnStart = false; // main.js sets this on touch devices: fresh runs start HELD under the zone hint
    this.reset();
  }

  on(name, cb) {
    (this._cbs[name] = this._cbs[name] || []).push(cb);
    return this;
  }
  emit(name, ...a) {
    const l = this._cbs[name];
    if (l) for (const cb of l) cb(...a);
  }

  setCamera(w, h, vs) {
    this.viewW = w;
    this.viewH = h;
    // Spawn just beyond the VIEW corner, in world units. vs<1 on phones
    // means the view spans more world than the CSS pixels — a ring sized
    // from CSS px spawned well inside the view's far corners and enemies
    // crept up unseen (playtest b20: "I don't see them until they're
    // almost on top of me" — on PC the same formula at vs=1 reads as
    // "enemies closing in from all directions", which is the target feel).
    const z = vs || 1;
    this.viewScale = z;
    this.spawnRadius = Math.hypot(w / z, h / z) / 2 + 80;
    // Cull just beyond the spawn ring — always outside what the camera
    // can show, so nothing pops in on-screen.
    this.cullR = this.spawnRadius + 240;
  }

  depthColorHue() {
    // Portal acts (R39): a themed world has a fixed identity hue — the world
    // IS the identity, so no per-depth ramp. Only neon keeps the ramp below.
    const w = CFG.themes.worlds[this.theme];
    if (w) return w.hue;
    // The old linear ramp ran through the RESERVED warm window (0-90°) at
    // d6-d8 — the art doc allows warm only for the player + Warden, never for
    // the full-screen cave fill (FE-ordered fix). d1-5 keep the cool ramp
    // (d1 unchanged: 200); d6+ cycles teal -> green inside the cool band, so
    // no depth can ever repaint the cave warm. The 336 -> 170 jump at d6 is
    // covered by the depth flash — the "crossing into a new zone" beat.
    const d = this.depth;
    if (d <= 5) return 200 + (d - 1) * 34;
    // 18-step (not 20): a 20-step cycle lands d10 on 90° — the exact edge of
    // the reserved warm window. 170/152/134/116/98 stays unambiguously cool.
    return 170 - 18 * ((d - 6) % 5);
  }

  depthColor() {
    return `hsl(${this.depthColorHue()}, 90%, 62%)`; // comma syntax so withAlpha() can append alpha safely
  }

  recomputeScale() {
    this.depthScale = depthScale(this.depth, this.time);
  }

  addShake(n) { this.shake = Math.max(this.shake, n); }
  flash(a, color) { this.flashA = Math.max(this.flashA, a); this.flashColor = color; }
  bossAlive() { return this.enemies.some((e) => e.boss && !e.dead); }

  // Arena (R41): the room the Warden fight happens in. Centered on the
  // player at the Warden's arrival, sized from the view (world units), so
  // the rim is just beyond the camera's reach on every screen.
  openArena() {
    const p = this.player;
    const r = Math.hypot(this.viewW / this.viewScale, this.viewH / this.viewScale) / 2 * CFG.arena.scale;
    this.arena = { x: p.x, y: p.y, r, t: 0 };
  }

  reset() {
    this.mode = 'title';
    this.time = 0;
    this.depth = 1;
    this.depthTimer = 0;
    this.portal = null;   // portal acts (R39): open on a Warden's death — walk in to descend
    this.arena = null;    // R41: the rim around the Warden fight + waiting room (a room, not a plane)
    this.theme = 'neon';  // the world you're in (depth 1 = the original cave)
    this.prevTheme = null; // the world from two descents back (run texture: no A-B-A)
    this.worldPath = ['neon']; // the route you fell through (game-over path line, R41 FE)
    this.kills = 0;
    this.score = 0;
    this.newBest = false;
    this.depthScale = depthScale(1, 0);
    this.fireT = 0;
    this.pendingLevels = 0;
    this.levelUpOptions = null;
    this.shake = 0;
    this.hitstop = 0;
    this.flashA = 0;
    this.flashColor = '#fff';
    this.levelRing = -1; // seconds since level-up flash; <0 = inactive
    this.calmT = 0;      // seconds of no normal spawns after a Warden clear
    this.wardenWarn = 0; // s until the next Warden (0 = none imminent) — the pre-warning herald
    // The deep's moment (R37): the 5th Warden kill offers one of three
    // strategy-reshaping cards, once per run. The offer queues behind any
    // pending level-ups, then takes a 0.7s breath of dark before it speaks.
    this.wardensDown = 0;
    this.deepQueued = false;
    this.deepFadeT = 0;
    this.deepChosen = null; // card id, or 'declined'
    this.novaT = 0;         // Crown of Light: seconds since the last nova
    this.streak = 0;     // kill streak (the "beacon")
    this.streakT = 0;    // time since last kill
    this.streakMult = 0; // 0..1, drives damage bonus + beacon glow
    this.comboScore = 0; // extra score earned while the beacon is up
    this.glow = CFG.glow.start; // light fuel (0..max)
    this.held = false;   // the world waits for the first touch (zone tutorial, touch only)
    this.dim = false;    // glow failed: heal + hide, at a cost
    this.dimT = 0;       // visual dim blend 0..1 (~300 ms): the ghost state is seen, not just flagged
    this.flareRing = -1; // seconds since the flare ring; <0 = inactive
    this.shockwave = null; // the Warden's expanding "don't be HERE" ring; null = none (one boss at a time)
    this.slowChain = 0;   // Slow Light: kills already landed in the current chain
    this.slowChainT = 0;  // seconds left in the 1.5s chain window (sim time; pauses in hitstop, like everything)
    this.firstLightArmed = 0; // First Light: armed at the re-light, consumed by the next kill
    this.feverT = 0;      // Re-light Fever: seconds left of 2x damage + fire rate
    this.mutCount = {};
    this.lastMut = null; // most recently picked card (tie-break for beaconTint)
    this.enemies = [];
    this.projectiles = [];
    this.enemyProjectiles = [];
    this.motes = [];
    this.particles = [];
    this.director = makeDirector();
    this.lastCause = null; // a new run names no death until one happens
    this.player = this.freshPlayer();
  }

  freshPlayer() {
    return {
      x: 0, y: 0, vx: 0, vy: 0,
      radius: CFG.player.radius,
      hp: CFG.player.maxHp,
      maxHp: CFG.player.maxHp,
      level: 1,
      xp: 0,
      xpNext: CFG.xp.basePerLevel,
      invuln: 0,
      hurtChain: 0, hurtChainT: 0, // chained-hurt pain (R32)
      lastLightSpent: false,
      absentT: 0, absentX: 0, absentY: 0, // Remembered: seconds of absence + re-form spot
      shattersLeft: 0,                    // Remembered: shatters left this run
      dashT: 0, dashCd: 0, dashActive: false, dashBig: false, dashDir: { x: 1, y: 0 }, trailT: 0,
      facing: 0,
      trail: [],
      stats: {
        damage: CFG.weapon.damage,
        fireRate: CFG.weapon.fireRate,
        projSpeed: CFG.weapon.projSpeed,
        projRadius: CFG.weapon.projRadius,
        projCount: CFG.weapon.projCount,
        pierce: 0,
        speed: CFG.player.speed,
        magnet: CFG.xp.magnetBase,
        regen: 0,
        lifesteal: 0,
        crit: 0,
        critDmg: 2,
        dashCdMax: CFG.dash.cooldown,
        seeker: 0,
        aoeRadius: 0,
        aoeDmg: 0,
        thorns: 0,
        dimVeil: 0,   // Hollow Light: 1 = while dim you can't fire; the dash IS the weapon (wider, harder)
        dashFlare: 0, // Flare Dash: 1 = 40+ glow dashes burn 30 for a wide hit
        slowLight: 0, // Slow Light: stacks (kill hold = base + (0.08/0.12) * 0.5^chain)
        lantern: 0,   // Lantern: stacks (max 3) — above 60 glow, banked light pushes the swarm back
        firstLight: 0,// First Light: 1 = first kill after each re-light hits 2x + flares
        nova: 0,      // Crown of Light (deep card): 1 = the worm IS the weapon
        remembered: 0,// Remembered (deep card): 1 = shatter, not die (glow is the life bank)
        hardlight: 0, // Hard Light (deep card): 1 = no decay, kills feed +2
        blackFeast: 0,// Black Feast: 1 = kills cost glow, missing glow = damage
        lastLight: 0, // Last Light: 1 = once, dying at 50+ glow revives you
        feverMax: 0,  // Re-light Fever: seconds of 2x after each re-light
      },
    };
  }

  start() {
    this.reset();
    this.mode = 'playing';
    this.held = this.holdOnStart; // synchronous: no event-ordering to go wrong (playtest R14)
    this.dropWarmupMotes();
    this.audio.startMusic();
    this.emit('start');
  }

  togglePause() {
    if (this.mode === 'playing') { this.mode = 'paused'; this.audio.stopMusic(); }
    else if (this.mode === 'paused') { this.mode = 'playing'; this.audio.startMusic(); }
  }
  // Zone tutorial (touch): a fresh run starts HELD — the world is frozen under
  // the MOVE/DASH hint line until the player's first touch releases it.
  setHeld(on) { this.held = !!on; }
  isPlaying() { return this.mode === 'playing'; }

  // -------------------------------------------------------------------------
  update(dt) {
    // Held: the zone tutorial has the world frozen under the hint line.
    if (this.held) return;

    // Clamp to keep physics stable after tab switches / hitches.
    dt = Math.min(dt, 1 / 30);

    // Effects always tick (in every mode, so a fast picker can't leave the ring frozen).
    this.shake = Math.max(0, this.shake - (this.shake * CFG.fx.shakeDecay + 3) * dt);
    if (this.flashA > 0) this.flashA = Math.max(0, this.flashA - dt * 2.2);
    if (this.levelRing >= 0) this.levelRing += dt;
    if (this.flareRing >= 0) this.flareRing += dt;

    if (this.hitstop > 0) { this.hitstop -= dt; return; }

    if (this.mode === 'gameover' || this.mode === 'levelup' || this.mode === 'deepchoice') {
      // Let the last moment settle: particles + motes keep drifting. In
      // deepchoice the cleared field's light settles around you while the
      // deep speaks (motes still collect, so pending level-ups queue behind).
      for (const pt of this.particles) updateParticle(pt, dt);
      this.particles = this.particles.filter((p) => p.life > 0);
      if (this.mode !== 'gameover') for (const m of this.motes) updateMote(m, this, dt);
      this.motes = this.motes.filter((m) => !m.dead);
      return;
    }
    if (this.mode !== 'playing') return;

    this.time += dt;
    this.depthScale = depthScale(this.depth, this.time);
    this.updateCombo(dt);
    this.updateGlow(dt);

    // The deep's breath (R37): the offer grows behind any pending level-up,
    // then takes 0.7s of dark before it speaks. The kill-stay (0.35s) already
    // played out — the player sees their triumph first.
    if (this.deepQueued && this.pendingLevels === 0) {
      this.deepFadeT -= dt;
      if (this.deepFadeT <= 0) {
        this.deepQueued = false;
        this.mode = 'deepchoice';
        this.audio.play('deep');
        this.audio.setDim(true);      // the theatrical dim bed (restored on the choice)
        this.audio.setIntensity(0);
        this.emit('deepchoice');
      }
    }

    this.updatePlayer(dt);
    this.dashHit();

    // Portal acts (R39): the waiting room. The world still ticks (you can
    // reposition, motes drift, glow runs), but the director stands down —
    // no spawns, frozen 90s clock. Stepping into the ring descends.
    if (this.portal) {
      this.portal.t += dt;
      const p = this.player;
      // The descent is a beat you TAKE (R39 QA N1): an absent (shattered)
      // player can't take it — the check resumes on the first frame back.
      // Without this, shattering inside the trigger descended the corpse.
      if (p.absentT <= 0 && Math.hypot(p.x - this.portal.x, p.y - this.portal.y) < CFG.portal.r + p.radius) {
        this.descendPortal();
      }
    }

    directorUpdate(this.director, this, dt);
    // Arena (R41): the Warden's arrival closes the room. It stands through
    // the kill + the waiting room and ends only at the descent.
    if (this.arena) this.arena.t += dt;
    if (!this.arena && this.bossAlive()) this.openArena();
    this.updateFiring(dt);

    // Enemies
    for (const e of this.enemies) updateEnemy(e, this, dt);
    this.updateLantern(dt);
    this.handleContacts();
    this.updateShockwave(dt);
    // Sim-ticked (not the always-on effects block) so these freeze with the game.
    // Slow Light chain window ticks in sim time (the hitstop freeze pauses it).
    if (this.slowChainT > 0) {
      this.slowChainT -= dt;
      if (this.slowChainT <= 0) this.slowChain = 0;
    }
    this.feverT = Math.max(0, this.feverT - dt);

    // Player projectiles
    for (const p of this.projectiles) {
      updateProjectile(p, this, dt);
      this.projectileCollide(p);
    }
    // Enemy projectiles
    for (const p of this.enemyProjectiles) {
      updateEProj(p, this, dt);
      const pl = this.player;
      if (p.life > 0 && !p.dead && dist(p.x, p.y, pl.x, pl.y) < p.radius + pl.radius) {
        if (pl.invuln <= 0 && !pl.dashActive) { this.damagePlayer(p.dmg, null, !!p.boss, 'spore'); }
        p.dead = true;
      }
    }
    // Motes
    for (const m of this.motes) updateMote(m, this, dt);
    // Particles
    for (const pt of this.particles) updateParticle(pt, dt);

    // Cleanup
    // Bosses are exempt from the distance cull so a player can't out-run a Warden to make it vanish.
    this.enemies = this.enemies.filter((e) => !e.dead && (e.boss || dist(e.x, e.y, this.player.x, this.player.y) < this.cullR));
    this.projectiles = this.projectiles.filter((p) => !p.dead && p.life > 0);
    this.enemyProjectiles = this.enemyProjectiles.filter((p) => !p.dead && p.life > 0);
    // Locked (mid-pull) motes are cull-exempt like bosses: sustained movement
    // is slower than the lock speed, so a started pull always collects even if
    // the player keeps running (QA R38: a dash-kiter used to drop them).
    this.motes = this.motes.filter((m) => !m.dead && (m.locked || dist(m.x, m.y, this.player.x, this.player.y) < this.cullR));
    if (this.motes.length > CFG.fx.maxMotes) this.motes.splice(0, this.motes.length - CFG.fx.maxMotes);
    this.particles = this.particles.filter((p) => p.life > 0);

    this.score = Math.floor(this.time * 10 + this.kills * 25 + this.comboScore);
    this.checkLevel();
  }

  // -------------------------------------------------------------------------
  updatePlayer(dt) {
    const p = this.player;
    const inp = this.input;

    // Remembered: the shattered worm doesn't exist — no movement, no firing,
    // no contact. The world keeps running (glow 0 = dim, so the Warden goes
    // blind on your death). Re-form: last position, half hp, 3s invuln.
    if (p.absentT > 0) {
      p.absentT -= dt;
      if (p.absentT <= 0) {
        p.absentT = 0;
        p.x = p.absentX; p.y = p.absentY;
        p.hp = Math.ceil(p.maxHp * 0.5);
        p.invuln = 3;
      }
      return;
    }

    // Analog stick (touch) wins when it has a value; keyboard booleans are the fallback.
    let mx = inp.ax || 0, my = inp.ay || 0;
    if (!mx && !my) {
      mx = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
      my = (inp.down ? 1 : 0) - (inp.up ? 1 : 0);
    }
    const moving = mx !== 0 || my !== 0;
    if (moving) { const l = Math.hypot(mx, my); mx /= l; my /= l; }

    // Dash trigger
    if (inp.dash && p.dashCd <= 0 && !p.dashActive) {
      p.dashActive = true;
      p.dashT = CFG.dash.time;
      p.dashCd = p.stats.dashCdMax;
      p.dashHit = new Set(); // creatures already hit by this dash
      p.dashDir = moving ? { x: mx, y: my } : { x: Math.cos(p.facing), y: Math.sin(p.facing) };
      p.invuln = Math.max(p.invuln, CFG.dash.invuln);
      this.audio.play('dash');
      this.addShake(3);
      // Flare Dash: at 40+ glow the dash IS a flare (reuses the flare ring
      // visual). Burning 30 at 40-59 glow drops you into dim — power with teeth.
      p.dashBig = !!p.stats.dashFlare && this.glow >= 40;
      if (p.dashBig) { this.gainGlow(-30); this.flareRing = 0; }
    }

    let tvx, tvy;
    if (p.dashActive) {
      p.dashT -= dt;
      tvx = p.dashDir.x * p.stats.speed * CFG.dash.speedMul;
      tvy = p.dashDir.y * p.stats.speed * CFG.dash.speedMul;
      p.trailT -= dt;
      if (p.trailT <= 0) { p.trailT = CFG.dash.trailEvery; p.trail.push({ x: p.x, y: p.y, life: 0.35 }); }
      if (p.dashT <= 0) { p.dashActive = false; p.dashBig = false; }
    } else {
      tvx = mx * p.stats.speed;
      tvy = my * p.stats.speed;
    }
    // R46 PLAYER CALL: the ramp into speed felt floaty on the device —
    // rate 16 → 22 (95% of target in ~140ms instead of ~190ms).
    p.vx = damp(p.vx, tvx, 22, dt);
    p.vy = damp(p.vy, tvy, 22, dt);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    // The arena rim (R41): a hard wall, no bounce — kiting ends here. A
    // dash can overshoot the rim; the clamp simply brings you back.
    if (this.arena) {
      const a = this.arena;
      const dx = p.x - a.x, dy = p.y - a.y;
      const d = Math.hypot(dx, dy);
      const rim = a.r - p.radius;
      if (d > rim) { p.x = a.x + (dx / d) * rim; p.y = a.y + (dy / d) * rim; }
    }
    if (moving) p.facing = Math.atan2(my, mx);
    for (const g of p.trail) g.life -= dt;
    p.trail = p.trail.filter((g) => g.life > 0);

    if (p.dashCd > 0) p.dashCd -= dt;
    if (p.invuln > 0) p.invuln -= dt;
    if (p.hurtChainT > 0) { p.hurtChainT -= dt; if (p.hurtChainT <= 0) p.hurtChain = 0; }
    if (p.stats.regen > 0) p.hp = Math.min(p.maxHp, p.hp + p.stats.regen * dt);
  }

  // The "beacon": a rolling kill streak that makes good play feel like power.
  updateCombo(dt) {
    if (this.streak > 0) {
      this.streakT += dt;
      if (this.streakT > CFG.combo.window) this.streak = 0;
    }
    this.streakMult = Math.min(1, this.streak * CFG.combo.perKill);
    this.comboScore += this.streakMult * CFG.combo.scorePerSec * dt;
  }

  // Glow: light is fuel. Feed it with kills and motes or fade to dim — the
  // cave heals the unlit and the swarm loses them, but the unlit strike weakly
  // and far less far. Flaring back scatters what's close.
  updateGlow(dt) {
    const G = CFG.glow;
    // ~300 ms blend into/out of the ghost palette — the state must be *seen*
    this.dimT += ((this.dim ? 1 : 0) - this.dimT) * Math.min(1, dt * 9);
    // Hard Light (deep card): the light never fades — the economy stops being
    // a clock and becomes a ledger (bank it, spend it; dim only by spending).
    this.glow = clamp(this.glow - (this.player.stats.hardlight ? 0 : G.decay) * dt, 0, G.max);
    if (!this.dim && this.glow <= G.dimAt) {
      this.dim = true;
      this.audio.play('dim'); // the dark takes you — the state must be heard
      this.emit('dim', true);
    } else if (this.dim && this.glow >= G.brightAt) {
      this.dim = false;
      this.emit('dim', false);
      this.flare();
      // Re-light Fever: the survival chore is the DPS metronome.
      if (this.player.stats.feverMax > 0) this.feverT = this.player.stats.feverMax;
      // First Light: the chore ends with a punch — arm the 2x until the next kill.
      if (this.player.stats.firstLight) this.firstLightArmed = 1;
    }
    if (this.dim) this.player.hp = Math.min(this.player.maxHp, this.player.hp + G.dimHeal * dt);
  }
  gainGlow(v) { this.glow = clamp(this.glow + v, 0, CFG.glow.max); }
  flare() {
    const F = CFG.glow.flare;
    const p = this.player;
    this.flash(0.22, '#fff3c4');
    this.addShake(6);
    this.hitstop = Math.max(this.hitstop, 0.09); // the re-light holds a beat — it is the payoff of the dark
    this.flareRing = 0;
    this.audio.play('flare');
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      spawnParticle(this, p.x, p.y, '#fff3c4', 3, F.radius / 0.4, 0.4, a, 0.05);
    }
    for (const e of this.enemies) {
      if (e.dead) continue;
      if (e.lost) { e.lost = false; e.sx = p.x; e.sy = p.y; } // re-lighting re-acquires
      const d = dist(e.x, e.y, p.x, p.y);
      if (d < F.radius + e.radius) {
        const nx = (e.x - p.x) / (d || 1), ny = (e.y - p.y) / (d || 1);
        e.kbx += nx * F.knockback; e.kby += ny * F.knockback;
        this.damageEnemy(e, F.dmg);
      }
    }
  }

  // Dashing is a tool: phase through creatures to damage + scatter them.
  dashHit() {
    const p = this.player;
    if (!p.dashActive || !p.dashHit) return;
    const big = !!p.dashBig; // Flare Dash: wider reach, much harder hit
    // Hollow Light (R41 rework): while dim the dash IS the weapon — 40%
    // wider reach, 1.5x cut. Dim has no safe room to sit in; it has a
    // high-skill melee state (FE ruling; the old contact-nullify is gone).
    const hollowDim = !big && this.dim && !!p.stats.dimVeil;
    const reach = p.radius + (big ? 58 : 18 * (hollowDim ? 1.4 : 1));
    const kb = big ? 620 : CFG.dash.knockback;
    for (const e of this.enemies) {
      if (e.dead || p.dashHit.has(e)) continue;
      const rr = e.radius + reach;
      const dx = e.x - p.x, dy = e.y - p.y;
      if (dx * dx + dy * dy <= rr * rr) {
        p.dashHit.add(e);
        this.damageEnemy(e, p.stats.damage * (big ? 4 : 1.5 * (hollowDim ? 1.5 : 1))); // scales with your weapon, so it never becomes the flat "safe" answer
        const d = Math.hypot(dx, dy) || 1;
        e.kbx += (dx / d) * kb;
        e.kby += (dy / d) * kb;
        e.hitFlash = 1;
        spawnParticle(this, e.x, e.y, e.color, 3, 220, 0.3);
      }
    }
  }

  // Lantern: banked light is a PRESENCE. Above the threshold the aura pushes
  // the swarm back — full force at the core, zero at the rim. The Warden is
  // immune (boss rule: the anchor isn't pushed, the swarm is). Below the
  // threshold the aura collapses: spending your light shrinks your light.
  updateLantern(dt) {
    const n = this.player.stats.lantern;
    if (!n || this.glow < CFG.lantern.glowAt) return;
    const L = CFG.lantern;
    const p = this.player;
    const r = L.radius + (n - 1) * L.radiusStep;
    const push = L.push + (n - 1) * L.pushStep;
    for (const e of this.enemies) {
      if (e.dead || e.boss) continue;
      const dx = e.x - p.x, dy = e.y - p.y;
      const d = Math.hypot(dx, dy);
      const rim = r + e.radius;
      if (d < rim && d > 0.001) {
        const f = 1 - d / rim;
        e.x += (dx / d) * push * f * dt;
        e.y += (dy / d) * push * f * dt;
      }
    }
  }

  // The Warden's death is the release: the whole field bursts into light-motes
  // and the arena breathes for a moment before refilling.
  clearField() {
    this.calmT = CFG.spawn.calm;
    let dropped = 0;
    const room = Math.max(0, CFG.fx.maxMotes - this.motes.length);
    const cap = Math.min(70, room);
    for (const e of this.enemies) {
      if (e.boss || e.dead) continue;
      burst(this, e.x, e.y, e.color, 6, 220, 0.5);
      e.dead = true;
      if (dropped < cap) {
        const n = dropped < cap - 20 ? 2 : 1;
        for (let i = 0; i < n && dropped < cap; i++) {
          // R41: these are the re-light field — the Warden's death lights
          // the cave (they already carry the +1 glow every mote does; the
          // flag is render-only, so the field reads HOTTER than XP motes).
          this.motes.push({ x: e.x, y: e.y, vx: rand(-50, 50), vy: rand(-50, 50), value: 2, radius: 5, color: CFG.palette.mote, bob: rand(0, TAU), relight: true });
          dropped++;
        }
      }
    }
    this.enemies = this.enemies.filter((e) => !e.dead);
    this.addShake(14);
    this.flash(0.26, CFG.palette.mote);
  }

  // Portal acts (R39): the descent. Unclaimed light follows you — motes
  // convert to XP, nothing is left behind. New depth, new world (never the
  // same world twice in a row), and the 90s heartbeat restarts: the next
  // Warden arrives at the 90s mark of the new depth.
  descendPortal() {
    const from = this.theme;
    for (const m of this.motes) if (!m.dead) this.gainXp(m.value);
    this.motes = [];
    this.depth++;
    this.theme = this.pickTheme(from);
    this.prevTheme = from;
    this.worldPath.push(this.theme); // the descent adds a place to the route
    this.portal = null;
    this.arena = null; // the room ends when you walk through the door (R41)
    this.depthTimer = 0;
    this.recomputeScale();
    const d = this.director;
    d.bossDownAt = 0; // rhythm re-key: the new depth opens in the exhale
    d.sieged = false; // (x0.5 for 12s), builds through surge + the one siege,
    d.bossWas = false; // and ends on the Warden at the 90s mark
    d.timer = CFG.spawn.initialDelay;
    this.flash(0.3, this.depthColor());
    this.addShake(12);
    this.audio.play('descent');
    this.emit('descend', { depth: this.depth, theme: this.theme, from });
  }

  // The next world: a random themed world, never the one you're leaving,
  // never the one from two steps back (A-B-A reads as a loop, not a
  // descent — FE run-texture), and never Frost straight off Neon (both are
  // cool-dark caves; side by side they read as the same place — FE R40).
  pickTheme(exclude) {
    const pool = CFG.themes.active.filter(
      (t) => t !== exclude && t !== this.prevTheme && !(t === 'frost' && exclude === 'neon')
    );
    return pool.length ? choice(pool) : 'neon';
  }

  // Pre-scatter a ring of light so the opening seconds aren't dead air.
  dropWarmupMotes() {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + rand(-0.3, 0.3);
      const r = 70 + rand(0, 45);
      this.motes.push({ x: this.player.x + Math.cos(a) * r, y: this.player.y + Math.sin(a) * r, vx: 0, vy: 0, value: 1, radius: 4, color: CFG.palette.mote, bob: rand(0, TAU) });
    }
  }

  updateFiring(dt) {
    const p = this.player;
    if (p.absentT > 0) return; // Remembered: no worm, no light
    // Crown of Light (deep card): the worm IS the weapon — a nova every
    // 1.0s. Replaces the pulse entirely (no projectiles, no seekers, no
    // split/pierce), and like Hollow the unlit stay silent.
    if (p.stats.nova) {
      if (this.dim) { this.novaT = 0; return; }
      this.novaT += dt;
      if (this.novaT >= CFG.deep.nova.interval) { this.novaT = 0; this.novaBurst(); }
      return;
    }
    if (this.dim && p.stats.dimVeil) { this.fireT = 0; return; } // Hollow Light: the unlit don't fire
    const target = this.nearestTarget();
    if (!target) { this.fireT = 0; return; }
    this.fireT += dt;
    const interval = 1 / (p.stats.fireRate * (this.feverT > 0 ? 2 : 1)); // fever: 2x pulse rate
    let guard = 0;
    while (this.fireT >= interval && guard++ < 4) {
      this.fireT -= interval;
      this.fireSalvo(target);
    }
  }

  nearestTarget() {
    const p = this.player;
    const range = CFG.weapon.aimRange * (this.dim ? CFG.glow.dimRangeMul : 1); // the unlit strike close
    let best = null, bestD2 = range * range;
    for (const e of this.enemies) {
      if (e.dead) continue;
      if (e.kind === 'warden' && e.state === 'phase') continue; // phased Warden is a ghost: auto-fire must not burn bullets on it
      const dx = e.x - p.x, dy = e.y - p.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) { bestD2 = d2; best = e; }
    }
    return best;
  }

  fireSalvo(target) {
    const p = this.player;
    const s = p.stats;
    const base = angleTo(p.x, p.y, target.x, target.y);
    // Beacon power, dulled while dim. Black Feast: every missing glow point is
    // +1% damage (cap +100%, dim's 0.6x still applies). Fever: 2x for the window.
    const feast = s.blackFeast ? 1 + Math.min(1, 0.01 * (CFG.glow.max - this.glow)) : 1;
    const fever = this.feverT > 0 ? 2 : 1;
    const dmgBoost = (1 + this.streakMult * CFG.combo.maxDamageBonus) * feast * fever * (this.dim ? CFG.glow.dimDmgMul : 1);
    const n = s.projCount;
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * CFG.weapon.spread;
      const crit = chance(s.crit);
      const pr = makeProjectile(p.x, p.y, base + off, s, crit);
      pr.dmg = s.damage * dmgBoost;
      this.projectiles.push(pr);
    }
    for (let i = 0; i < s.seeker; i++) {
      const pr = makeProjectile(p.x, p.y, base + rand(-0.5, 0.5), s, false);
      pr.seeker = true;
      pr.dmg = s.damage * dmgBoost;
      this.projectiles.push(pr);
    }
    if (this.projectiles.length > 400) this.projectiles.splice(0, this.projectiles.length - 400);
    this.audio.play('shoot');
  }

  // Crown of Light (deep card): the pulse that replaced the beam. Same light
  // per target as a base beam (2.4× at 1.0s), but it fills the room. Uses
  // fireSalvo's boost chain (beacon × Black Feast × fever — there is no dim
  // term: the nova simply cannot fire while dim); no crit (a pulse, not a
  // shot). A phased Warden is a ghost: it passes through.
  novaBurst() {
    const p = this.player, s = p.stats, N = CFG.deep.nova;
    const R = N.radius * (s.projRadius / 5); // base projRadius is 5 → 160px
    const feast = s.blackFeast ? 1 + Math.min(1, 0.01 * (CFG.glow.max - this.glow)) : 1;
    const fever = this.feverT > 0 ? 2 : 1;
    const boost = (1 + this.streakMult * CFG.combo.maxDamageBonus) * feast * fever;
    const dmg = s.damage * N.dmgMul * boost;
    let hit = 0;
    for (const e of this.enemies) {
      if (e.dead) continue;
      if (e.kind === 'warden' && e.state === 'phase') continue;
      const rr = R + e.radius;
      if (dist2(p.x, p.y, e.x, e.y) <= rr * rr) { this.damageEnemy(e, dmg); hit++; }
    }
    if (hit) {
      this.flash(0.1, '#fff3c4');
      this.addShake(4);
      this.flareRing = 0; // the nova wears the flare ring as its face
      this.audio.play('flare');
    }
  }

  projectileCollide(p) {
    const pl = this.player;
    for (const e of this.enemies) {
      if (e.dead || p.hit.has(e)) continue;
      if (e.kind === 'warden' && e.state === 'phase') continue; // phased Warden is untargetable — a shot passes through
      const rr = p.radius + e.radius;
      const dx = e.x - p.x, dy = e.y - p.y;
      if (dx * dx + dy * dy <= rr * rr) {
        this.damageEnemy(e, p.dmg * (p.crit ? pl.stats.critDmg : 1));
        p.hit.add(e);
        p.pierce -= 1;
        spawnParticle(this, p.x, p.y, p.color, 2, 90, 0.25);
        if (p.pierce < 0) { p.dead = true; break; }
      }
    }
  }

  // The Warden's shockwave (A2+): one expanding ground ring, one field —
  // only one boss exists at a time. Ticked in the sim block (not the
  // always-on effects block) so it freezes with the game on pause/level-up.
  updateShockwave(dt) {
    const sw = this.shockwave;
    if (!sw) return;
    sw.r += sw.speed * dt;
    const pl = this.player;
    // Same guard as contact damage (handleContacts): i-frames + dash make
    // you safe, so the wave can't double-dip through invulnerability.
    if (!sw.hit && pl.invuln <= 0 && !pl.dashActive &&
        Math.abs(dist(pl.x, pl.y, sw.x, sw.y) - sw.r) < pl.radius + 14) {
      sw.hit = true;
      this.damagePlayer(CFG.warden.shockwave.dmg * this.depthScale.dmg, null, true, 'shockwave'); // Warden-originated: base dmg × the Warden's own depthScale multiplier
    }
    if (sw.r > sw.max) this.shockwave = null;
  }

  handleContacts() {
    const pl = this.player;
    if (pl.invuln > 0 || pl.dashActive) return;
    for (const e of this.enemies) {
      if (e.dead || e.contactCd > 0) continue;
      const rr = e.radius + pl.radius;
      const dx = e.x - pl.x, dy = e.y - pl.y;
      if (dx * dx + dy * dy <= rr * rr) {
        e.contactCd = 0.6;
        this.damagePlayer(e.dmg, e, !!e.boss); // Warden contact keeps its teeth (Hollow Light)
        break; // one hit per frame
      }
    }
  }

  damageEnemy(e, dmg, allowAoe = true) {
    if (e.dead) return;
    // First Light: while armed, every hit is the 2x (consumed by the kill,
    // so a hit that doesn't finish the target keeps the punch queued).
    // Multiplies with Fever on purpose — re-light fever first kill = 4x.
    if (this.player.stats.firstLight && this.firstLightArmed) dmg *= 2;
    e.hp -= dmg;
    e.hitFlash = 1;
    if (this.player.stats.lifesteal > 0)
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + dmg * this.player.stats.lifesteal);
    // Warden weight: a beat (brief freeze + shake + flash) each time it weakens past 75/50/25%.
    if (e.boss && e.hp > 0) {
      const frac = e.hp / e.maxHp;
      const last = e.phaseFrac !== undefined ? e.phaseFrac : 1;
      for (const th of [0.75, 0.5, 0.25]) {
        if (last > th && frac <= th) { this.hitstop = Math.max(this.hitstop, 0.06); this.addShake(9); this.flash(0.18, e.color); break; }
      }
      e.phaseFrac = frac;
    }
    if (e.hp <= 0) this.killEnemy(e, allowAoe);
  }

  killEnemy(e, allowAoe = true) {
    if (e.dead) return;
    e.dead = true;
    this.kills++;
    this.streak++;
    this.streakT = 0;
    // The deep feeds your light — unless Black Feast, where kills COST glow.
    // Dark Drink: while dim, mob kills pay DOUBLE (the veil invests).
    // The Warden keeps its +80 dump: the built-in anti-snowball.
    const S = this.player.stats;
    // Hard Light: kills feed +2 instead of +8 (the pool is a bank, not a clock).
    const killBase = S.hardlight ? CFG.deep.hardlightKillGlow : CFG.glow.gainKill;
    // Recorded design call (R37 QA N3): on the Hard Light + Black Feast combo,
    // Feast's −3 wins over Hard Light's +2 — two max-1 inversions, and the
    // bleed identity is the one that survives the collision.
    const killGlow = e.boss ? CFG.glow.gainWarden : (S.blackFeast ? -3 : killBase);
    this.gainGlow(killGlow);
    this.dropMotes(e);
    burst(this, e.x, e.y, e.color, CFG.fx.killBurst, 220, 0.6);
    // Slow Light: the kill is the beat. The first kill of a chain gets the
    // full hold; each chained kill (within 1.5s) holds half as much, so a
    // sustained spree settles back to the base hitstop and never stalls the
    // world. Boss kills keep their 0.35s (set below; Math.max dominates).
    if (!e.boss && S.slowLight > 0) {
      const k = this.slowChain;
      let bonus = (S.slowLight >= 2 ? 0.12 : 0.08) * Math.pow(0.5, k);
      if (bonus <= 0.005) bonus = 0;
      this.slowChain = this.slowChainT > 0 ? k + 1 : 1;
      this.slowChainT = 1.5;
      this.hitstop = Math.max(this.hitstop, CFG.fx.hitStop + bonus);
    } else {
      this.hitstop = Math.max(this.hitstop, CFG.fx.hitStop);
    }
    // First Light: the armed 2x is consumed by the kill — and the chore ends
    // with a push, visual + scatter only (110px, kb 200, no damage).
    if (S.firstLight && this.firstLightArmed) {
      this.firstLightArmed = 0;
      this.flareRing = 0;
      for (const o of this.enemies) {
        if (o.dead) continue;
        const dx = o.x - e.x, dy = o.y - e.y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= 110 * 110) {
          const d = Math.sqrt(d2) || 1;
          o.kbx += (dx / d) * 200;
          o.kby += (dy / d) * 200;
        }
      }
    }
    this.addShake(e.boss ? 18 : 2);
    this.audio.play(e.boss ? 'bossdown' : 'kill');

    if (e.boss) {
      this.hitstop = 0.35; // the kill lands as an event: time holds, then the world bursts
      this.flash(0.25, e.color);
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 20);
      this.clearField(); // the release: the whole field becomes light, then the arena breathes
      // Portal acts (R39): the descent is a place you walk into. R41: it
      // used to open on the Warden's corpse — but you kill the Warden at
      // point-blank range, so the gate opened under your feet and the
      // descent was a stumble, not a choice (player report). It now opens a
      // fixed walk away from the player, in a random direction: the cleared
      // field + the gate become a gathering run, and the descent is a
      // deliberate step. While it stands, the director stands down (frozen
      // clock, no spawns); stepping in calls descendPortal().
      {
        // R41 walls: the gate must open INSIDE the arena rim — the player
        // is clamped to the rim, so a gate beyond it would be unreachable.
        // Random direction first (variety), with a guaranteed fallback:
        // 260px toward the arena's center is always inside the rim.
        const p0 = this.player;
        const inArena = (x, y) => !this.arena ||
          Math.hypot(x - this.arena.x, y - this.arena.y) <= this.arena.r - 40;
        let a = rand(0, TAU);
        let x = p0.x + Math.cos(a) * CFG.portal.spawnDist;
        let y = p0.y + Math.sin(a) * CFG.portal.spawnDist;
        for (let i = 0; i < 16 && !inArena(x, y); i++) {
          a = rand(0, TAU);
          x = p0.x + Math.cos(a) * CFG.portal.spawnDist;
          y = p0.y + Math.sin(a) * CFG.portal.spawnDist;
        }
        if (!inArena(x, y)) {
          const cx = this.arena.x - p0.x, cy = this.arena.y - p0.y;
          const cd = Math.hypot(cx, cy) || 1;
          x = p0.x + (cx / cd) * CFG.portal.spawnDist;
          y = p0.y + (cy / cd) * CFG.portal.spawnDist;
        }
        this.portal = { x, y, t: 0 };
      }
      // The deep's moment (R37): the 5th Warden KILL — count kills, not
      // spawns, so any future bossEvery change keeps the trigger honest.
      // Once per run; the offer queues here and speaks after the breath.
      this.wardensDown++;
      if (this.wardensDown === CFG.deep.wardenKill && this.deepChosen === null) {
        this.deepQueued = true;
        this.deepFadeT = 0.7;
      }
      this.emit('bossdown', e);
    }

    if (allowAoe && this.player.stats.aoeRadius > 0) {
      const R = this.player.stats.aoeRadius;
      const D = this.player.stats.aoeDmg;
      for (const o of this.enemies) {
        if (o.dead || o === e) continue;
        const dx = o.x - e.x, dy = o.y - e.y;
        if (dx * dx + dy * dy <= R * R) this.damageEnemy(o, D, false); // no chain-aoe, prevents recursive explosions
      }
      burst(this, e.x, e.y, '#ffffff', 8, 320, 0.3);
    }
  }

  // Cause of death (R32): the game-over line. Every damage path classifies
  // from (src, bossHit, cause) — `cause` only disambiguates the two
  // src=null, bossHit=true paths (Warden spores vs the shockwave).
  causeOf(src, bossHit, cause) {
    if (bossHit) return src ? 'the Warden' : (cause === 'shockwave' ? 'the Warden’s shockwave' : 'the Warden’s spores');
    if (src) return 'swarmed by the ' + src.kind + 's'; // "by the darts" reads as a swarm, not a board game (FE)
    return 'eaten by spores';
  }

  damagePlayer(amount, src, bossHit = false, cause) {
    const p = this.player;
    // Remembered: while absent the worm doesn't exist — nothing can hit it,
    // and a second shatter/true-death mid-absence is impossible by this gate.
    if (p.absentT > 0) return;
    // (R41: Hollow Light's contact-nullify is GONE — the veil no longer
    // makes dim a safe haven. Dim is a deficit in every state; the card
    // now trades your gun for a harder, wider dash instead.)
    // Chained-hurt pain (R32): hits landing inside the window escalate, so a
    // swarm closing in feels like a spiral, not uniform chip.
    p.hurtChain += 1;
    p.hurtChainT = CFG.player.hurtChainWindow;
    const pain = 1 + Math.min(CFG.player.hurtChainCap, (p.hurtChain - 1) * CFG.player.hurtChainStep);
    this.lastCause = this.causeOf(src, bossHit, cause);
    p.hp -= amount * pain;
    this.streak = 0; // a hit breaks the beacon
    this.streakT = 0;
    p.invuln = CFG.player.invuln;
    this.addShake(7 + (pain - 1) * 10); // a full chain shakes ~50% harder than a lone hit
    this.flash(0.12 + (pain - 1) * 0.1, '#ff4d6d');
    burst(this, p.x, p.y, '#ff6b81', 12, 200, 0.4);
    this.audio.play('hurt');
    if (src && p.stats.thorns > 0) this.damageEnemy(src, amount * p.stats.thorns);
    if (p.hp <= 0) {
      // Last Light: once per run, dying at 50+ glow burns it all and re-lights you.
      // Gate order (FE R37): Last Light (50+) first, then Remembered (20+).
      if (p.stats.lastLight && !p.lastLightSpent && this.glow >= 50) {
        p.lastLightSpent = true;
        this.glow = 0;
        p.hp = Math.ceil(p.maxHp * 0.5);
        p.invuln = 3;
        this.flare(); // the re-light nuke: flash, ring, knockback, burst
      } else if (p.stats.remembered && p.shattersLeft > 0 && this.glow >= CFG.deep.shatterGlow) {
        // Remembered (deep card): you shatter, not die. Burn ALL your glow,
        // be absent 4s (the Warden goes blind on your death — glow 0 = dim),
        // re-form at half hp + 3s invuln. Not a re-light: no Fever.
        p.shattersLeft--;
        p.absentX = p.x; p.absentY = p.y;
        p.absentT = CFG.deep.shatterGap;
        p.invuln = 0;
        this.glow = 0;
        this.flare(); // the shatter nuke: flash, ring, knockback, burst
        this.audio.play('shatter');
      } else this.die();
    }
  }

  die() {
    if (this.mode === 'gameover') return;
    this.player.hp = 0;
    this.mode = 'gameover';
    burst(this, this.player.x, this.player.y, CFG.palette.player, 40, 320, 1.0);
    this.addShake(20);
    this.flash(0.4, '#ff4d6d');
    this.audio.stopMusic();
    this.audio.play('gameover');
    this.emit('gameover', {
      score: this.score, kills: this.kills,
      time: this.time, level: this.player.level, depth: this.depth,
      cause: this.lastCause, // the last hit that landed (the killing blow)
      path: this.worldPath.slice(), // the route: the last entry is where you fell
    });
  }

  gainXp(v) {
    this.player.xp += v;
  }

  dropMotes(e) {
    const xp = Math.max(1, Math.round(e.xp * (1 + (this.depth - 1) * CFG.xp.depthXpScale)));
    const n = Math.min(28, xp);
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU);
      const r = rand(0, 14);
      const m = { x: e.x + Math.cos(a) * r, y: e.y + Math.sin(a) * r, vx: rand(-30, 30), vy: rand(-30, 30), value: 1, radius: 4, color: CFG.palette.mote, bob: rand(0, TAU) };
      this.motes.push(m);
    }
  }

  checkLevel() {
    const p = this.player;
    while (p.xp >= p.xpNext && this.pendingLevels < 40) {
      p.xp -= p.xpNext;
      p.level++;
      p.xpNext = Math.floor(CFG.xp.basePerLevel * Math.pow(CFG.xp.growth, p.level - 1));
      this.pendingLevels++;
    }
    if (this.pendingLevels > 0 && this.mode === 'playing') {
      this.levelUpOptions = rollOptions(this);
      this.mode = 'levelup';
      this.levelRing = 0;
      this.audio.play('levelup');
      this.emit('levelup', this.levelUpOptions);
    }
  }

  // Build identity (1.1): the beacon ring tints toward the dominant stack —
  // highest card count, tie -> most recently picked. No card (or no tint
  // defined) = the classic gold. The ring is the build's face, not the body.
  // Inversion floor (FE R33): a HELD rule-inversion always telegraphs — the
  // ring is at least as cool as any one you carry (coolest wins). Without it
  // the dial lies about the exact builds it exists to celebrate (beam-6 +
  // hollow-1 would read as plain gold). Only the four named max-1 inversions
  // floor; defense/sustain can and should dominate on their own stacks.
  beaconTint() {
    let bestId = null, bestC = 0;
    for (const id of Object.keys(this.mutCount)) {
      if (this.mutCount[id] > bestC) { bestC = this.mutCount[id]; bestId = id; }
    }
    let m = bestId && ALL_CARDS.find((c) => c.id === bestId);
    if (bestId && this.lastMut && this.mutCount[this.lastMut] === bestC) {
      const t = ALL_CARDS.find((c) => c.id === this.lastMut);
      if (t) m = t;
    }
    let floor = null;
    // R37: the deep's cards are rule-inversions too — a held deep card always
    // telegraphs (band 316-344°), same as the pool inversions.
    for (const id of ['hollow', 'blackfeast', 'flaredash', 'lastlight', 'crown', 'remembered', 'hardlight']) {
      if ((this.mutCount[id] || 0) > 0) {
        const c = ALL_CARDS.find((c) => c.id === id);
        if (!floor || c.hue > floor.hue) floor = c;
      }
    }
    if (!m) return floor ? floor.tint : null; // a radiance-only build: gold, unless an inversion is held
    if (floor && floor.hue > m.hue) m = floor;
    return m.tint || null;
  }

  chooseMutation(i) {
    if (this.mode !== 'levelup' || !this.levelUpOptions) return;
    const m = this.levelUpOptions[i];
    applyMutation(this, m);
    this.pendingLevels--;
    if (this.pendingLevels > 0) {
      this.levelUpOptions = rollOptions(this);
      this.levelRing = 0;
      this.emit('levelup', this.levelUpOptions);
    } else {
      this.levelUpOptions = null;
      this.mode = 'playing';
    }
  }

  // The deep's offer (R37): 4 slots = the 3 cards + decline. Picking one
  // reshapes the rest of the run; declining is a real branch (a forced pick
  // between three bad options is a tax, not a decision). The world resumes
  // on the choice — the moment extends the exhale, the 90s cadence is untouched.
  chooseDeep(i) {
    if (this.mode !== 'deepchoice') return;
    const c = i < DEEP_CARDS.length ? DEEP_CARDS[i] : null;
    if (c) {
      c.apply(this);
      this.mutCount[c.id] = 1; // beacon floor + build identity (not in the 20-card pool)
      this.deepChosen = c.id;
      this.audio.play('upgrade');
    } else {
      this.deepChosen = 'declined';
    }
    this.mode = 'playing';
    this.flash(0.22, '#fff3c4'); // the light comes back
    this.audio.setDim(this.dim); // the theatrical dim bed ends; the real state owns it
    this.audio.setIntensity(Math.min(1, this.depth / 8));
  }
}
