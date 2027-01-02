// game.js — the Game class: owns all simulation state and the update loop.
// No DOM / canvas / localStorage here. It is fully driven by:
//   - this.input  (plain object the host mutates each frame)
//   - this.audio  (injected; no-op default so Node can run it)
//   - this.emit() (events the UI subscribes to: levelup, gameover, depth, boss)

import { CFG } from './config.js';
import { clamp, rand, choice, chance, dist, dist2, angleTo, TAU, damp, shuffle } from './util.js';
import {
  updateEnemy, makeEnemy, makeProjectile, updateProjectile,
  updateEProj, updateMote, updateParticle, burst, spawnParticle,
} from './entities.js';
import { makeDirector, directorUpdate, depthScale, depthEnv, swarmScale } from './director.js';
import { rollOptions, applyMutation, MUTATIONS, DEEP_CARDS } from './mutations.js';

const NOOP = { play() {}, startCrackHiss() { return () => {}; }, setTheme() {}, setIntensity() {}, setPressure() {}, setDensity() {}, setDim() {}, setWell() {}, setBall() {}, startMusic() {}, stopMusic() {}, muted: false };

// beaconTint reads every held card for build identity — the deep's ten are
// rule-inversions too and must telegraph like the pool's (looked up once, not
// per frame: the old pool-only find() returned undefined for them and threw
// on `c.hue`, freezing the render loop the moment a deep card was held).
const ALL_CARDS = [...MUTATIONS, ...DEEP_CARDS];

// b57 (device): the per-world Warden name for the death screen ("the shark",
// "the heron", "the scorpion" …) so the cause of death matches the world.
export const WARDEN_NOUN = {
  neon: 'eye', ember: 'sun', frost: 'glacier', abyss: 'leviathan', inkwell: 'nib',
  candy: 'peppermint', starlight: 'pulsar', circuit: 'chip', ocean: 'shark',
  garden: 'hornet', myth: 'gorgon', pantry: 'spoon', numbers: 'lemniscate',
  desert: 'scorpion', microbe: 'phage', space: 'red giant', storm: 'thunderbird',
  swamp: 'heron', crystal: 'gem', mecha: 'machine',
};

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
    this.depthScale = depthScale(this.depth); // b59.41: depth-only — the minutes term is gone from every dial
  }

  addShake(n) { this.shake = Math.max(this.shake, n); }
  flash(a, color) { this.flashA = Math.max(this.flashA, a); this.flashColor = color; }
  bossAlive() { return this.enemies.some((e) => e.boss && !e.dead); }

  // Arena (R41): the room the Warden fight happens in. Centered on the
  // player at the Warden's arrival, sized from the view (world units), so
  // the rim is just beyond the camera's reach on every screen.
  // b59.28: × bossMul — the Warden's stage runs 1.5× wide (player device
  // call): the fight's moves need room, and the room is the fight's.
  openArena() {
    const p = this.player;
    const r = Math.hypot(this.viewW / this.viewScale, this.viewH / this.viewScale) / 2 * CFG.arena.scale * CFG.arena.bossMul;
    this.arena = { x: p.x, y: p.y, r, t: 0 };
  }

  reset() {
    this.mode = 'title';
    this.time = 0;
    this.depth = 1;
    this.depthTimer = 0;
    this.portals = [];    // the forked descent (R57): 1-2 gates on a Warden's death, each labelled with the world it opens onto
    this.arena = null;    // R41: the rim around the Warden fight + waiting room (a room, not a plane)
    this.theme = 'neon';  // the world you're in (depth 1 = the original cave)
    this.prevTheme = null; // the world from two descents back (run texture: no A-B-A)
    this.worldPath = ['neon']; // the route you fell through (game-over path line, R41 FE)
    this.kills = 0;
    // b59.125 (player: "Completely remove the concept of score? It's not
    // really grounded or needed"): the score is GONE — a run is judged by
    // DEPTH (how far) and TIME (how fast). depthTime = the run-second the
    // CURRENT depth was first entered (depth only ever increases, so
    // current = max) — the ledger's "time" is THIS, not the death time
    // (the player's call: no die-quickly incentive at equal depth).
    this.depthTime = 0;
    this.depthScale = depthScale(1);
    this.fireT = 0;
    this.pendingLevels = 0;
    this.levelUpOptions = null;
    // b59.31: the Level-10 branch. apexChosen[cardId] = the apex id picked;
    // apexCard is the card whose 3-way branch is currently on screen.
    this.apexChosen = {};
    this.apexCard = null;
    this.shake = 0;
    this.hitstop = 0;
    this.flashA = 0;
    this.flashColor = '#fff';
    this.levelRing = -1; // seconds since level-up flash; <0 = inactive
    this.calmT = 0;      // seconds of no normal spawns after a Warden clear
    this.wardenWarn = 0; // s until the next Warden (0 = none imminent) — the pre-warning herald
    // The deep's moment (R37; b59.116: the descent gates): descending into
    // depth 5 / 10 / 15 offers three of the not-yet-held deep cards. The
    // offer queues behind
    // any pending level-ups, then takes a 0.7s breath of dark before it speaks.
    this.wardensDown = 0;
    this.deepQueued = false;
    this.deepFadeT = 0;
    this.deepOffer = null;   // b59.31: this moment's 3 cards (from the ten-card deep)
    this.deepChosen = null; // last deep card id (b59.148: decline is gone — the deep's word is taken)
    this.warDrum = false;   // b59.31: War Drum — recomputed each frame (a Warden is alive)
    this.streak = 0;     // kill streak (the "beacon")
    this.streakT = 0;    // time since last kill
    this.streakMult = 0; // 0..1, drives damage bonus + beacon glow
    this.glow = CFG.glow.start; // light fuel (0..max)
    this.held = false;   // the world waits for the first touch (zone tutorial, touch only)
    this.stressMode = false; // b60: the debug stress bench is running (see startStress)
    // R48: the dim state is GONE. The OVERDRIVE bonus is computed, not
    // tracked — one comparison per frame, no hysteresis, no heal.
    // (b57 device rename: BRIGHT → OVERDRIVE, a neutral name for the state.)
    this.overdrive = this.glow >= CFG.glow.overdriveAt;
    this.flareRing = -1; // seconds since the flare ring; <0 = inactive
    this.bombs = [];      // Delayed Fuse (b57): the dash bombs burning their fuse
    this.bombBlast = null; // the newest detonation's expanding ring {x,y,max,t}
    this.arcs = [];       // Chain Arc (b57): the live zap lines, fading in sim time
    this.dashFaults = []; // b59.136 Seismic/Faultline: the crack lines left by a dashing body {x,y,ang,t,hit} (the Gravity Well's corpse wells are retired)
    this.dashEmbers = []; // b59.148 Emberwake (deep): the burning dash trails {x1,y1,x2,y2,t} — 4s of DoT along the path
    this.shockwave = null; // the Warden's expanding "don't be HERE" ring; null = none (one boss at a time)
    this.cracks = [];    // b59.27 (FE act): the Foundry's floor tears — the stomp's verb (the ring is its delivery)
    this.chillZones = []; // b59.28 (FE act): the Glacier's frost patches — where an ice shard dies, the floor remembers (slow, no damage)
    this.strikeFX = null; // the Tempest's bolt IMPACT flash {x,y,ang,t,seed} (R59.20 FE fold)
    this.aoeRings = [];  // b59.155 Detonator: the kill-blast's radius tell — a faint ring (happens a lot: kept subtle)
    this.shotN = 0;       // b59.44 Overload: SHOTS fired this run (the 9th is the beam — b59.50: per shot, not per projectile)
    this.beams = [];      // b59.44 Overload: live beam lines (the render fades them)
    this.burnLines = [];  // b59.44 Overload/Afterlight: the lingering cuts (burn, then fade)
    this.dashShocks = []; // b59.50 Seismic Dash: the ground-wave rings (the render blooms them)
    // (R48: firstLightArmed/feverT removed with the re-light; b57: First
    // Light's crossing-burst is gone with the card — the crossing now only
    // ticks, Fever is a while-OVERDRIVE bonus.)
    this.mutCount = {};
    this.picks = []; // b59.113: the pick LOG (the auto-save replays it to rebuild the build)
    this.lastMut = null; // most recently picked card (tie-break for beaconTint)
    this.enemies = [];
    this.projectiles = [];
    this.enemyProjectiles = [];
    this.motes = [];
    this.particles = [];
    this.director = makeDirector();
    this.lastCause = null; // a new run names no death until one happens
    this.lastHitClose = false; // b59.39: the killing blow was a body-on-body hit (contact/Warden)
    this.player = this.freshPlayer();
  }

  freshPlayer() {
    return {
      x: 0, y: 0, vx: 0, vy: 0,
      radius: CFG.player.radius,
      hp: CFG.player.maxHp,
      maxHp: CFG.player.maxHp,
      hpGain: 0, // b59.131: the pool's collected max-HP gains (Chitin) — Trickster's Bargain folds them to half efficacy; rebuilt by the pick replay on restore
      level: 1,
      xp: 0,
      xpNext: CFG.xp.basePerLevel,
      invuln: 0,
      hurtChain: 0, hurtChainT: 0, // chained-hurt pain (R32)
      hurtT: 0, // b59.33: the split HP bar — the main's half flashes white when ITS pool pays
      absentT: 0, absentX: 0, absentY: 0, // Remembered: seconds of absence + re-form spot
      wardUp: false, wardT: 0,            // Ward (b57): shield up? + seconds to the next charge
      shattersLeft: 0,                    // Remembered: shatters left this run
      dashT: 0, dashCd: 0, dashActive: false, dashBig: false, dashDir: { x: 1, y: 0 }, trailT: 0,
      dashChainT: 0, dashChainPending: false, // b59.33 Afterstep: the follow-up window (+ armed, opens at dash end)
      echo: null, // b59.32 Simulacrum: the second body (null until the card is held)
      kin: null,   // b59.134 Friend: the trailing friend (null = not summoned / dead)
      moonPhase: 0, // b59.134 Moons: the ring's spin (shared by sim + render)
      slipT: 0, // b59.28 Slipstream: time left on the dash's wake (replaces parrySnd)
      facing: 0,
      trail: [],
      stats: {
        damage: CFG.weapon.damage,
        damageBase: CFG.weapon.damage, // b59.157: the base Focal Beam / Heavy Shot re-derive damage from (additive +X%/lvl). A test can override this (a strong bot) and the cards scale THAT, not CFG.
        fireRate: CFG.weapon.fireRate,
        projSpeed: CFG.weapon.projSpeed,
        projRadius: CFG.weapon.projRadius,
        projCount: CFG.weapon.projCount,
        pierce: 0,
        speed: CFG.player.speed,
        magnet: CFG.xp.magnetBase,
        presence: 0,    // Presence (b59.44, replaces Burrow): stacks — creatures in range take +12%/level from you
        hpMoteLvl: 0,  // b59.169 Sap rework: the red-mote level (0 = the card isn't held — no red motes at all)
        crit: 0,
        critDmg: 2,
        dashCdMax: CFG.dash.cooldown,
        dashCdBase: CFG.dash.cooldown, // b59.31: Coolant subtracts from THIS (additive −10%/lvl)
        dashCdCut: 0,                  // b59.31: Coolant passive level
        dashExtend: 0,                 // b59.112: Long Dash (ex-Blade Dash) — dash duration bonus (+0.15/lvl); distance and i-frames ride it
        seeker: 0,
        aoeRadius: 0,
        aoeDmg: 0,
        thorns: 0,
        finisher: 0,   // Finisher (b57 rework of Wide Cut): stacks — +75%/lvl to creatures below half vitality
        dashFlare: 0,  // Flare Dash: 1 = 40+ glow dashes burn 20 for a wide hit
        overload: 0,   // Overload (b59.44, replaces Deep Charge): stacks — the 9th shot becomes a meter-gated beam
        ward: 0,       // Ward (b57 rework of Repulsor): stacks (max 2) — a shield absorbs the next hit, then recharges
        scorch: 0,     // Scorch (b57 rework of Breakthrough): stacks (max 2) — shots apply a burn
        wadded: 0,     // Wadded Shot (deep card, b59.112, ex-Nova Crown): 1 = the salvo fuses into one round
        emberwake: 0,  // Emberwake (deep card, b59.148): 1 = the dash leaves a burning trail (4s DoT)
        remembered: 0, // Remembered (deep card): 1 = shatter, not die (glow is the life bank)
        hardlight: 0,  // Hard Light (deep card): 1 = no decay, kills feed +2
        novaStep: 0,   // Nova Step (deep card, b59.31): 1 = the dash detonates
        deepSlam: 0,   // b59.127 Deep Slam (deep card): 1 = the dash's i-frames become a 50/50 exchange
        deadfall: 0,   // Deadfall (deep): 1 = every kill detonates
        relentless: 0, // Relentless (deep): 1 = the beacon never goes out
        warDrum: 0,    // War Drum (deep): 1 = +50% dmg / +25% speed while a Warden lives
        deathThroes: 0, // Death Throes (deep): 1 = below 10% HP, +100% dmg / +30% fire rate
        bargain: 0,    // Trickster's Bargain (deep): 1 = the world runs on half a soul
        simulacrum: 0, // Simulacrum (deep, b59.32): 1 = you are two (see player.echo)
        overdrivePulse: 0, // Fever: stacks — while OVERDRIVE, fire rate +15% per level
        dashBomb: 0,       // Delayed Fuse (b57): stacks — dashing leaves a 3s bomb (dmg + radius per level)
        arc: 0,            // Chain Arc (b57): stacks (max 2) — a landed shot arcs to the nearest other
        boomerang: 0,      // Boomerang (b57): stacks (max 2) — shots turn home and strike again
        slipstream: 0,    // Slipstream (b59.28, replaces Parry): stacks (max 2) — dashing leaves a wake: +30% move speed for 1.2s / 1.8s (L2)
        range: 0,          // Long Shot (b57, skill): stacks (max 2) — the farther a shot flies, the harder it hits
        // --- b59.31 (player): the 10-card expansion — every stat a new card
        // scales. b59.96: active cards are max 8 with a 3-way apex branch
        // at L8 (the per-level steps are unchanged).
        armor: 0,          // Ablative Plating: flat % damage reduction (cap 80%)
        xpMult: 1,         // Knowledge Hoard: multiplies all XP gained
        glowMult: 1,       // Glow Capacitor: multiplies glow gained from kills
        knockback: 0,      // Repulsor Rounds: px/s push a landed shot applies
        momentum: 0,       // Kill Momentum: card level — +4% dmg per live stack

        seismic: 0,        // Seismic Dash (b59.31): stacks — the dash sends a ground shockwave
        furnace: 0,        // Bloodfurnace (b59.31): stacks — below half HP, damage scales with missing HP
        kin: 0,            // b59.134 Friend: level — the friend's HP + damage multiplier
        moons: 0,          // b59.134 Moons: level = moons on the ring
      },
      // b59.31 transient combat state (kill-rhythm cards):
      momentumN: 0, momentumT: 0, // Kill Momentum: live stacks + time to next expiry
      frenzyT: 0,                 // Executioner/Frenzy apex: +25% fire rate window
      berserkT: 0,                // Momentum/Berserk apex: -20% dmg taken window
      riotT: 0,                   // Repulsor/Riot apex: x3 knockback window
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

  // b60 (player, debug): STRESS TEST MODE — a debug-only door on the main
  // menu (?debug). A benchmark run, not a run: depth 20 (the director's d20
  // spawn/health/rate table, held at the TOP of the level's rate ramp —
  // director.js pins the clock while stressMode stands), in the campaign's
  // last world, the player holding EVERY mutation at its max through the
  // REAL pick paths (plus the Simulacrum deep card), the Warden never
  // spawning (no Warden → no portals → the field never ends), and the
  // player unable to fall (hurt/die are no-ops that heal — the run is a
  // machine test of the full build's entity load). It touches NO save
  // data: main.js skips the auto-save, the ledger commit and the
  // gameover screen while this.stressMode is set — the benchmark must
  // never write, clear or resume the player's real descent. Quit is the
  // pause menu's QUIT (a stress run retires nothing — it saved nothing).
  startStress() {
    this.start();
    this.stressMode = true;
    this.theme = 'mecha'; // the 20-roadmap's last world — a d20 world
    this.prevTheme = 'crystal';
    this.worldPath = ['neon', 'mecha'];
    this.depth = 20;
    this.recomputeScale(); // depthScale(20): the d20 spawn/health/speed table
    // At the TOP of the level's rate ramp from frame one (the director's
    // stress branch holds it there): the bench measures d20 at its densest
    // spawn rate immediately, not after a 90s warm-up.
    this.depthTimer = CFG.depth.every;
    // The full deck through the real pick paths (the profile11 pattern):
    // every card to its own max, the 8th pick of a branched card resolved
    // on the first apex (index 0 — the benchmark doesn't care which branch).
    for (const m of MUTATIONS) {
      for (let i = 0; i < m.max; i++) {
        this.pendingLevels = 1; this.levelUpOptions = [m]; this.mode = 'levelup';
        this.chooseMutation(0);
        if (this.mode === 'apex') this.chooseApex(0);
      }
    }
    const sim = DEEP_CARDS.find((c) => c.id === 'simulacrum');
    this.mode = 'deepchoice'; this.deepOffer = [sim]; this.chooseDeep(0);
    this.mode = 'playing';
    this.pendingLevels = 0; this.levelUpOptions = null;
    this.emit('stress'); // the host re-keys the audio bed (start's 'start' event fired on the pre-bench theme)
  }

  // b59.47 (player flow): a FINISHED run retires to the main menu — the
  // title screen's PLAY / HIGH SCORES doors take it from there. Only a
  // dead run may retire (a live run keeps running). QA B3 (b59.47): the
  // retire RE-RESETS — the death burst has played its moment on the end
  // screen (the 1.8s wait), so the menu is the boot menu: a clean neon
  // cave, not the frozen battlefield (frozen particles mid-burst read
  // as a bug at 35% veil opacity).
  toTitle() {
    if (this.mode !== 'gameover') return;
    this.reset();
    this.mode = 'title';
  }

  togglePause() {
    if (this.mode === 'playing') { this.mode = 'paused'; this.audio.stopMusic(); }
    else if (this.mode === 'paused') { this.mode = 'playing'; this.audio.startMusic(); }
  }

  // b59.113 (player): the AUTO-SAVE — the run's persistent slice, written by
  // main.js at every 'descend' (your last portal). A resumed run re-enters
  // the world it descended into, FRESH: the Warden fight is still ahead, and
  // no in-flight state is stored (projectiles, Warden state machines, glow,
  // streak — the expensive 80%, deliberately out). The build is not a stat
  // snapshot — it is the pick LOG replayed, so a card that scales off
  // another's apply-time state lands exactly as it did in the live run.
  serializeRun() {
    const p = this.player;
    return {
      v: 1, // format version; main.js stamps the build
      depth: this.depth,
      theme: this.theme,
      worldPath: this.worldPath.slice(),
      picks: this.picks,
      lastMut: this.lastMut,
      depthTime: this.depthTime, // b59.125: the score is gone — the ledger's time is what restores
      time: this.time,
      kills: this.kills,
      wardensDown: this.wardensDown,
      hp: p.hp, maxHp: p.maxHp,
      level: p.level, xp: p.xp, xpNext: p.xpNext,
      echo: p.echo && p.echo.alive ? { hp: p.echo.hp, maxHp: p.echo.maxHp } : null,
    };
  }

  // The shape check (QA B2 precedent: shape the loads, not just the parse).
  // `build` is the writing build's stamp — a future code change discards a
  // shape it no longer understands instead of corrupting a run.
  static validateRunSave(v, build) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    if (v.build !== build || v.v !== 1) return false;
    if (!Number.isInteger(v.depth) || v.depth < 1 || v.depth > 21) return false;
    if (typeof v.theme !== 'string' || !v.theme) return false;
    if (!Array.isArray(v.worldPath) || !Array.isArray(v.picks)) return false;
    if (!Number.isFinite(v.depthTime) || !Number.isFinite(v.time) || !Number.isFinite(v.kills)) return false;
    if (!Number.isFinite(v.hp) || !Number.isFinite(v.maxHp) || v.maxHp <= 0) return false;
    for (const pk of v.picks) {
      if (!pk || typeof pk !== 'object' || typeof pk.id !== 'string' || !pk.t) return false;
      if (pk.t === 'a' && typeof pk.apex !== 'string') return false;
    }
    return true;
  }

  // Restore into a FRESHLY STARTED game (main.js: start(), then this).
  restoreRun(s) {
    // b59.131 QA (the re-roll's round-trip pin caught it): the replay
    // rebuilds the build, but the LOG must be carried too — the next
    // portal's auto-save re-serializes this.picks, and an empty log would
    // write a save that restores with NO build.
    this.picks = s.picks.slice();
    for (const pk of s.picks) {
      if (pk.t === 'm') {
        const m = MUTATIONS.find((c) => c.id === pk.id);
        if (m) applyMutation(this, m);
      } else if (pk.t === 'a') {
        const m = MUTATIONS.find((c) => c.id === pk.id);
        const a = m && m.apex.find((x) => x.id === pk.apex);
        if (m && a) { this.apexChosen[m.id] = a.id; a.apply(this); this.mutCount[m.id] = m.max; }
      } else if (pk.t === 'd') {
        const c = DEEP_CARDS.find((x) => x.id === pk.id);
        if (c) {
          // b59.131: the re-roll's DEAL is the 'm'/'a' picks that follow
          // it in the log — replaying the card would re-deal a different
          // random hand. Replay the ownership only.
          if (c.id !== 'reroll') c.apply(this);
          this.mutCount[c.id] = 1;
        }
      }
    }
    if (s.lastMut) this.lastMut = s.lastMut;
    this.depth = s.depth;
    this.theme = s.theme;
    this.worldPath = s.worldPath.slice();
    this.recomputeScale();
    this.depthTime = s.depthTime || 0; // b59.125: the score is gone — the ledger's time restores
    this.time = s.time;
    this.kills = s.kills;
    this.wardensDown = s.wardensDown || 0;
    const p = this.player;
    p.maxHp = s.maxHp; p.hp = Math.min(s.hp, s.maxHp);
    p.level = s.level || 1; p.xp = s.xp || 0; p.xpNext = s.xpNext || p.xpNext;
    if (s.echo && p.echo && p.echo.alive) { p.echo.hp = s.echo.hp; p.echo.maxHp = s.echo.maxHp; }
  }

  // b59.113 (player): the pause menu's door OUT — a mid-run quit. The run
  // ends UNRECORDED (no score commit, no name): quitting is not dying. The
  // last portal's save stands — it was written at the descent.
  quitRun() {
    if (this.mode !== 'paused') return;
    this.audio.stopMusic();
    this.reset();
    this.mode = 'title';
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

    if (this.mode === 'gameover' || this.mode === 'levelup' || this.mode === 'deepchoice' || this.mode === 'apex') {
      // Let the last moment settle: particles + motes keep drifting. In
      // deepchoice the cleared field's light settles around you while the
      // deep speaks (motes still collect, so pending level-ups queue behind).
      for (const pt of this.particles) updateParticle(pt, dt);
      this.particles = this.particles.filter((p) => p.life > 0);
      if (this.mode !== 'gameover') for (const m of this.motes) updateMote(m, this, dt);
      this.motes = this.motes.filter((m) => !m.dead);
      return;
    }
    if (this.mode === 'surfacing') {
      // b59.170/b59.174: the surface ceremony — advance the cinematic
      // timeline (render.js reads g.surfacing.t and draws the landscape):
      // WHITE hold → FADE (the surface's own music swells in on the same
      // 2s — the bed's built-in fade-in) → empty field → SPAWN → WALK. The
      // run's TIME stays frozen (the record ends when you walk out). At the
      // walk's end the scene freezes (frozen → the render's bg clock stops),
      // and after the hold the run ends: finalizeSurface emits the SAME
      // gameover payload as before, the name screen loads over the freeze,
      // and the music keeps playing under it. No skip (player ruling) —
      // the length is the only knob.
      const s = this.surfacing, SF = CFG.surface;
      const walkEnd = SF.white + SF.spawn + SF.walk;
      s.t += dt;
      if (!s.music && s.t >= SF.white) {
        s.music = true;
        this.audio.setTheme('surface');
        this.audio.setIntensity(0); // the calm tier — a dawn, not a fight
        this.audio.startMusic();
      }
      if (s.t >= walkEnd) s.frozen = true;
      if (s.t >= walkEnd + SF.hold) this.finalizeSurface();
      return;
    }
    if (this.mode !== 'playing') return;

    this.time += dt;
    this.depthScale = depthScale(this.depth); // b59.41: depth-only — the minutes term is gone from every dial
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
    this.updateCompanions(dt); // b59.134: Friend (the rear-arc trailer) + Moons (the ring)
    this.dashHit();

    // Portal acts (R39; R57 forked): the waiting room. The world still
    // ticks (you can reposition, motes drift, glow runs), but the director
    // stands down — no spawns, frozen 90s clock. Stepping into a gate
    // descends to the world that gate names.
    if (this.portals.length) {
      const p = this.player;
      for (const pt of this.portals) {
        pt.t += dt;
        // The descent is a beat you TAKE (R39 QA N1): an absent (shattered)
        // player can't take it — the check resumes on the first frame back.
        // Without this, shattering inside the trigger descended the corpse.
        // b59.112 (device: "the copy is not treated as a full player: can't
        // enter the portal"): the ECHO is a full player — either body walking
        // into the gate takes the descent.
        const ec = p.echo;
        if (p.absentT <= 0 && (Math.hypot(p.x - pt.x, p.y - pt.y) < CFG.portal.r + p.radius
          || (ec && ec.alive && Math.hypot(ec.x - pt.x, ec.y - pt.y) < CFG.portal.r + p.radius))) {
          this.descendPortal(pt);
          break;
        }
      }
    }

    directorUpdate(this.director, this, dt);
    // b59.39: the music breathes with the same act the spawns run on — the
    // director's rhythm envelope (quiet 0.5 → surge 1.25 → hold 1.1) maps to
    // pressure 0 → 1 → 0.8, so after a Warden's death the bed LOOSENS into
    // the exhale and TIGHTENS again through the surge. Density: a thick
    // field (24+ live) thickens the melody's rhythm grid.
    const env = depthEnv(this.director, this);
    this.audio.setPressure((env - CFG.rhythm.quietMul) / (CFG.rhythm.surgeMul - CFG.rhythm.quietMul));
    this.audio.setDensity(this.enemies.length >= 24);
    // Arena (R41): the Warden's arrival closes the room. It stands through
    // the kill + the waiting room and ends only at the descent.
    if (this.arena) this.arena.t += dt;
    if (!this.arena && this.bossAlive()) this.openArena();
    this.updateFiring(dt);

    // Enemies
    // b59.38 (frost): THE STILLNESS — the Warden's hold FREEZES the whole
    // swarm for `frozenT` seconds (the room holds its breath; the Warden
    // itself keeps running its state machine — it is the stillness).
    const frozen = this.frozenT > 0;
    if (frozen) this.frozenT -= dt;
    // b59.53 (player): THE STILLNESS turns the floor to ICE for `ice`
    // seconds — armed at the dispatch with the hold (entities.js), it
    // outlives the lunge, so the rink is the whole move's floor.
    if (this.iceT > 0) this.iceT -= dt;
    for (const e of this.enemies) {
      if (frozen && !e.boss) continue;
      updateEnemy(e, this, dt);
    }
    // b59.36 (player, device): "keep enemies within 2 screens of the player,
    // if enemy goes out, wrap around like periodic boundary (if player is
    // running away eventually it will be moved in front of the player)".
    // The open field is a TORUS centred on you: an enemy that drifts more
    // than a screen-diagonal away re-enters on the far side of the cell at
    // the same offset. Running away never empties the field — a lapped
    // enemy crosses the far boundary and comes back AROUND, so the swarm
    // can sit in front of you. The Warden's ROOM (the arena, R41) stays a
    // room — the wrap stands down inside it — and the Warden itself is
    // never wrapped.
    if (!this.arena) {
      const wp = this.player;
      const A = Math.hypot(this.viewW, this.viewH) / (2 * this.viewScale); // the cell half-side: one screen-diagonal in world units
      const C = 2 * A;
      for (const e of this.enemies) {
        if (e.boss || e.dead) continue;
        if (e.x - wp.x < -A) e.x += C; else if (e.x - wp.x > A) e.x -= C;
        if (e.y - wp.y < -A) e.y += C; else if (e.y - wp.y > A) e.y -= C;
      }
    }
    // b59.136 Seismic/Faultline: the crack line bites — creatures crossing
    // the band take 1× shot damage ONCE (per line, per creature). Bosses
    // are exempt, same as the wave (the deck's boss-exclusion convention).
    if (this.dashFaults.length) {
      const F = CFG.seismic.fault;
      for (const f of this.dashFaults) {
        const ca = Math.cos(f.ang), sa = Math.sin(f.ang);
        for (const e of this.enemies) {
          if (e.dead || e.boss || f.hit.has(e)) continue;
          const dx = e.x - f.x, dy = e.y - f.y;
          const u = dx * ca + dy * sa; // along the line
          if (Math.abs(u) > F.len / 2 + e.radius) continue;
          const v = Math.abs(-sa * dx + ca * dy); // across the band
          if (v < F.halfW + e.radius) {
            f.hit.add(e);
            this.damageEnemy(e, this.player.stats.damage, false);
          }
        }
      }
    }
    // b59.147 Slipstream/Wake Current: while the wake is live, the LAST
    // dash's path is a CURRENT — creatures near the line are dragged
    // toward the nearest point on it (not toward the player; the wake
    // pulls the swarm along the way you ran). The Warden is exempt (the
    // boss keeps its own fight grammar, same as the Seismic wave). A
    // position offset, so the arena clamp and the torus wrap still rule.
    const wp = this.player;
    if (wp.slipT > 0 && this.apex('slipstream') === 'wakecurrent' && wp.wakeTrail) {
      const tr = wp.wakeTrail;
      const C = CFG.slipstream.current;
      const ex = tr.x2 - tr.x1, ey = tr.y2 - tr.y1;
      const len2 = ex * ex + ey * ey;
      if (len2 >= 1) { // a zero-length dash (rooted) leaves no path
        for (const e of this.enemies) {
          if (e.dead || e.boss) continue;
          const t = clamp(((e.x - tr.x1) * ex + (e.y - tr.y1) * ey) / len2, 0, 1);
          const cx = tr.x1 + ex * t, cy = tr.y1 + ey * t;
          const dx = cx - e.x, dy = cy - e.y;
          const d = Math.hypot(dx, dy);
          if (d < C.radius && d > 1) {
            const step = Math.min(C.strength * dt, d);
            e.x += (dx / d) * step;
            e.y += (dy / d) * step;
          }
        }
      }
    }
    this.updateWard(dt);
    // b59.25 (FE act): THE STAR FALLS — this frame's well source. During
    // the swell + hold the star's pull bends the player, the motes and
    // the stray shots; the collapse is the fade-out. This ALSO drives the
    // music's red-shift: the whole boss bed glides down a semitone while
    // the star is up (setWell no-ops when unchanged, so per-frame is free)
    // and snaps back the moment the collapse starts — the tell in the
    // ears. A Warden killed mid-well simply stops matching, so the
    // shift always ends even if the states never run to completion.
    const ws = this.enemies.find((e) => e.boss && (e.state === 'wellSwell' || e.state === 'wellHold' || e.state === 'wellCollapse')) || null;
    this.wellSource = ws;
    this.audio.setWell(!!ws && ws.state !== 'wellCollapse');
    // b59.67: THE SHARK CIRCLES — the DRONE sounds while the swim is
    // on (the world-true ear tell; the stand has the telegraph voice
    // from the dispatch). A Warden killed mid-swim stops matching and
    // the drone ends with the body. setBall no-ops when unchanged.
    const bs = this.enemies.find((e) => e.boss && e.state === 'ballSwim') || null;
    this.audio.setBall(!!bs);
    // Scorch (b57): the burn ticks in sim time — it freezes with the world,
    // like everything. Kills credit normally (the burn IS your damage).
    // b59.31: the burn table also serves the Plating/Molten Core apex (which
    // brands attackers even without the Scorch card), so tick when EITHER
    // source is live.
    // b59.32 QA B1: the Molten trigger is body-aware (the wounded body's
    // pool), so the tick must be too — a brand lit by the ECHO's low pool
    // would otherwise freeze forever (gate reads the main, main is full).
    const moltenHot = this.player.hp < this.player.maxHp * 0.25
      || (this.player.echo && this.player.echo.alive && this.player.echo.hp < this.player.echo.maxHp * 0.25);
    // b59.156: Inferno's 2× is retired with the slot (now Slow Burn).
    const burnDps = CFG.scorch.dps * this.player.stats.scorch
      + (this.apexChosen.plating === 'molten' && moltenHot ? CFG.scorch.dps : 0);
    // QA b59.31: the Pyre and Spines brands own per-enemy flags — their tick
    // survives OVERDRIVE dropping mid-burn (a global gate would freeze it).
    if (burnDps > 0 || this.apex('thorns') === 'spines' || this.apex('fever') === 'pyre') {
      for (const e of this.enemies) {
        if (e.dead || e.burnT <= 0) continue;
        // b59.156 Scorch/Slow Burn: the burn itself is the slow — the deck's
        // slow idiom (slowT/slowF), refreshed every tick while it burns.
        if (this.apex('scorch') === 'slowburn' && !e.boss) {
          e.slowT = Math.max(e.slowT || 0, 0.2);
          e.slowF = Math.max(e.slowF || 0, 0.3);
        }
        const dps = burnDps + (e.spineBurn ? CFG.scorch.dps : 0) + (e.pyreBrand ? CFG.scorch.dps : 0);
        if (dps <= 0) continue;
        e.burnT -= dt;
        e.hp -= dps * dt;
        if (Math.random() < dt * 10) spawnParticle(this, e.x, e.y, '#ff9a3c', 2, 60, 0.3); // an ember
        if (e.hp <= 0) this.killEnemy(e, true);
      }
    }
    // b59.44 Overload/Afterlight: the lingering cut — a line that keeps
    // burning while it fades. Ticked like the scorch (direct HP, kills credit
    // normally, sim-time). The Warden burns too: a cut that doesn't know what
    // crosses it (the loop has no boss filter by design — FE: the 6 dps on a
    // 7500 HP boss is nothing, and a simpler rule is better flavor).
    if (this.burnLines.length) {
      const al = CFG.overload;
      for (const e of this.enemies) {
        if (e.dead) continue;
        for (const bl of this.burnLines) {
          const ddx = bl.x2 - bl.x1, ddy = bl.y2 - bl.y1;
          const L2 = ddx * ddx + ddy * ddy || 1;
          let t = ((e.x - bl.x1) * ddx + (e.y - bl.y1) * ddy) / L2;
          if (t < 0) t = 0; else if (t > 1) t = 1;
          const cx = bl.x1 + ddx * t, cy = bl.y1 + ddy * t;
          const rr = al.alHalfW + e.radius;
          if ((e.x - cx) ** 2 + (e.y - cy) ** 2 <= rr * rr) {
            e.hp -= al.alDps * dt;
            if (Math.random() < dt * 8) spawnParticle(this, e.x, e.y, '#ff9a3c', 2, 60, 0.3); // an ember
            if (e.hp <= 0) { this.killEnemy(e, true); break; }
          }
        }
      }
    }
    this.handleContacts();
    this.updateShockwave(dt);
    this.updateCracks(dt); // b59.27: the floor's burn ticks with the sim (freezes on pause, like the wave)
    this.updateChillZones(dt); // b59.28: the frost patches age out with the sim
    if (this.strikeFX) { this.strikeFX.t -= dt; if (this.strikeFX.t <= 0) this.strikeFX = null; }
    if (this.aoeRings.length) { // b59.155: the Detonator's blast tells age out with the sim
      for (const r of this.aoeRings) r.t += dt;
      this.aoeRings = this.aoeRings.filter((r) => r.t < r.life);
    }
    this.updateBombs(dt);
    // Chain Arc: the zap lines fade in sim time (a zap is a hit, so it
    // freezes with the world, like everything else).
    for (let i = this.arcs.length - 1; i >= 0; i--) {
      this.arcs[i].t -= dt;
      if (this.arcs[i].t <= 0) this.arcs.splice(i, 1);
    }
    // b59.136 Seismic/Faultline: the crack heals over its life, then closes.
    for (let i = this.dashFaults.length - 1; i >= 0; i--) {
      this.dashFaults[i].t -= dt;
      if (this.dashFaults[i].t <= 0) this.dashFaults.splice(i, 1);
    }
    // b59.148 Emberwake (deep): the burning trail — a DoT, not a crossing
    // bite: whatever stands on the line takes dps× shot damage PER SECOND
    // (the tick is continuous, so a creature on the line for 1s pays 1×).
    // b59.157 (player: "it should hit the warden"): the Warden is NOT
    // exempt — the trail is a lingering 4s hazard, not an instantaneous
    // dash bite, so the boss can stand in the fire it created. (Faultline
    // and Seismic keep their exemption: they ARE the instant dash hit.)
    if (this.dashEmbers.length) {
      const E = CFG.deep.emberwake;
      const perTick = this.player.stats.damage * E.dps * dt;
      for (const b of this.dashEmbers) {
        const ex = b.x2 - b.x1, ey = b.y2 - b.y1;
        const len = Math.hypot(ex, ey);
        if (len < 1) continue; // a zero-length dash (rooted) leaves no path
        const ca = ex / len, sa = ey / len;
        for (const e of this.enemies) {
          if (e.dead) continue;
          const dx = e.x - b.x1, dy = e.y - b.y1;
          const u = dx * ca + dy * sa; // along the line
          if (u < -e.radius || u > len + e.radius) continue;
          const v = Math.abs(-sa * dx + ca * dy); // across the band
          if (v < E.halfW + e.radius) this.damageEnemy(e, perTick, false);
        }
        // b59.149 (player, on the AC's P0: "it shouldn't be pre-burnt and
        // charred, it should be BURNING — particles!"): the fire is ALIVE —
        // rising embers are born along the line (the sim owns them, so they
        // freeze with the world). The heat is freshest at the player's end
        // (x2: where the dash finished), so the birth is biased that way;
        // the rate starves with the fade (last 1.5s the fire dies down).
        // b59.149m (device: "drop the number of particles to like max 7 at
        // once for performance"): the birth is capped at 7 LIVE embers —
        // count the tagged live particles (dead ones are culled each frame,
        // so the count is the on-screen count) and skip while the cap is met.
        const liveEmbers = this.particles.reduce((n, p) => n + (p.tag === 'ember' ? 1 : 0), 0);
        if (liveEmbers < 7 && Math.random() < 1.1 * Math.min(1, b.t / 1.5 + 0.1)) {
          const t = Math.pow(Math.random(), 0.55); // bias toward x2 (the fresh end)
          const c = Math.random();
          spawnParticle(this, b.x1 + ex * t, b.y1 + ey * t,
            c < 0.45 ? '#ffd9a0' : (c < 0.8 ? '#ff5a2a' : '#ff2a12'),
            rand(1.5, 4), rand(25, 70), rand(0.4, 0.9), -Math.PI / 2, 0.7, 'ember');
        }
      }
      for (let i = this.dashEmbers.length - 1; i >= 0; i--) {
        this.dashEmbers[i].t -= dt;
        if (this.dashEmbers[i].t <= 0) this.dashEmbers.splice(i, 1);
      }
    }
    // (b59.28: Parry is retired — player device call: "only the Warden does
    // projectiles, it's not as valuable". Its slot takes Slipstream, a
    // movement-timing card that pays in every fight, not just the boss one.)
    // Sim-ticked (not the always-on effects block) so these freeze with the game.
    // b59.44 Overload/Afterlight: the cuts burn out in sim time (like the
    // scorch — the floor freezes with the world).
    for (let i = this.burnLines.length - 1; i >= 0; i--) {
      this.burnLines[i].t -= dt;
      if (this.burnLines[i].t <= 0) this.burnLines.splice(i, 1);
    }
    if (this.beams.length) {
      for (const b of this.beams) b.t -= dt;
      this.beams = this.beams.filter((b) => b.t > 0);
    }
    if (this.dashShocks.length) {
      for (const d of this.dashShocks) d.t -= dt;
      this.dashShocks = this.dashShocks.filter((d) => d.t > 0);
    }
    // Player projectiles
    for (const p of this.projectiles) {
      updateProjectile(p, this, dt);
      this.projectileCollide(p);
    }
    // Enemy projectiles (b59.23: Warden radials only — basic enemies are
    // contact-only, so nothing player-parried ever flies this list)
    for (const p of this.enemyProjectiles) {
      updateEProj(p, this, dt);
      const pl = this.player;
      if (p.life > 0 && !p.dead && dist(p.x, p.y, pl.x, pl.y) < p.radius + pl.radius) {
        if (pl.invuln <= 0 && !pl.dashActive) { this.threatHit(p.x, p.y, p.dmg, null, !!p.boss, 'spore'); } // b59.32: the shot's point of impact chooses the body
        // b59.38 (myth): THE IDOL'S GAZE — the bolt ROOTS the player (the
        // control is the verb). Applied even on i-frames (it is not the
        // damage that matters); DASHING through is the break (the counter
        // costs the dash you already pay).
        if (p.gaze && !pl.dashActive) pl.rootT = CFG.warden.acts.gaze.root;
        p.dead = true;
      }
      // b59.134 (player: "everything that could damage the player damages
      // him" — at the friend's 0.5× dial): a bolt that finds the friend is
      // spent on the friend.
      const kk = this.player.kin;
      if (kk && kk.alive && !p.dead && p.life > 0 && dist(p.x, p.y, kk.x, kk.y) < p.radius + kk.radius) {
        this.damageKin(p.dmg, null);
        p.dead = true;
      }
      // b59.28 (FE act): THE GLACIER RINGS — a shard that dies drops a
      // chill patch where it fell (the room remembers where the ice landed).
      if (p.frostShard && p.life <= 0 && !p.dead) {
        const f = CFG.warden.acts.frost;
        if (this.chillZones.length >= 24) this.chillZones.shift(); // the ice melts: a cap, like the cracks'
        this.chillZones.push({ x: p.x, y: p.y, r: f.patchR, age: 0, life: f.patchLife });
      }
      // b59.28 (FE act): THE HERON DROPS THE BOG-SPORE — the blob that runs
      // out of arc PUFFS: a burst (the Warden's tier dmg) and two darts out
      // of the mud. The puff is the tell's payoff; the darts are the tax.
      if (p.spore && p.life <= 0 && !p.dead) {
        const sp = CFG.warden.acts.spore;
        burst(this, p.x, p.y, sp.color, 10, 160, 0.5);
        this.audio.play('sporeLand'); // b59.114 (audit, FE): the landing PLOPS — the signature's payoff (a big visible crash + burst + darts) was silent
        if (dist(p.x, p.y, pl.x, pl.y) < sp.burstR + pl.radius && pl.invuln <= 0 && !pl.dashActive) {
          this.threatHit(p.x, p.y, p.dmg, null, true, 'spore'); // b59.32: the puff's centre chooses the body
        }
        this.kinDisc(p.x, p.y, sp.burstR, p.dmg, null); // b59.156: the puff's blast reaches the friend on his own radius
        for (let i = 0; i < sp.darts; i++) {
          if (this.enemies.length >= CFG.spawn.maxConcurrent) break; // the cap is the cap
          const d = makeEnemy('dart', p.x, p.y, swarmScale(this.depth)); // b59.165
          const a = rand(0, TAU);
          d.kbx = Math.cos(a) * rand(120, 200); d.kby = Math.sin(a) * rand(120, 200);
          this.enemies.push(d);
        }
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

    this.checkLevel();
  }

  // -------------------------------------------------------------------------
  updatePlayer(dt) {
    const p = this.player;
    const inp = this.input;

    // Remembered: the shattered worm doesn't exist — no movement, no firing,
    // no contact. The world keeps running around the absence. Re-form: last
    // position, half hp, 3s invuln. (R48: the old "Warden goes blind on your
    // death" note is gone with the dim.)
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
    // b59.35 QA MAJOR: the CHAIN dash needs a FRESH press (an edge), not a
    // held key — a single 180 ms touch tap holds input.dash through the whole
    // burst, and a held Space/Shift would otherwise auto-fire the free second
    // dash (one tap = a double). The normal dash keeps the base level
    // behavior (dash on ready while the key is down).
    const dashEdge = inp.dash && !this.dashHeld;
    this.dashHeld = inp.dash;
    // b59.33 Afterstep: the follow-up dash (dashChainT > 0) is allowed even
    // while the normal cooldown still runs — that IS the free second phase.
    const chainReady = p.dashChainT > 0 && dashEdge;
    if (inp.dash && (p.dashCd <= 0 || chainReady) && !p.dashActive) {
      p.dashActive = true;
      p.dashX0 = p.x; p.dashY0 = p.y; // b59.156 Flare Dash/The Path: the lane's origin
      // b59.38 (myth): THE IDOL'S GAZE — DASHING breaks the root (the
      // counter costs the dash you already pay).
      if (p.rootT > 0) p.rootT = 0;
      // b59.112 Long Dash: a longer dash at the same speed travels FARTHER.
      p.dashT = CFG.dash.time * (1 + p.stats.dashExtend);
      p.dashCd = p.stats.dashCdMax;
      p.dashHit = new Set(); // creatures already hit by this dash
      p.novaFired = false;   // b59.31: the Nova Step burst is ONCE per dash (dashHit ticks every frame)
      // b59.51 (player): this dash is BOTH bodies' dash — the echo gets its
      // own hit ledger and its own Nova Step gate (first-class, not a ghost).
      if (p.echo && p.echo.alive) { p.echo.dashHit = new Set(); p.echo.novaFired = false; }
      // b59.33 Afterstep: a NORMAL dash arms the follow-up window (it opens
      // when this burst ends); a CHAIN dash consumes it — one follow-up per
      // dash, never an infinite chain.
      if (p.stats.afterstep) {
        if (chainReady) p.dashChainT = 0;
        else p.dashChainPending = true;
      }
      // b59.28 Slipstream (replaces Parry): the dash leaves its wake —
      // +30% move speed for a while. The dash itself is unchanged (it has
      // its own speedMul); the wake is what the NEXT seconds inherit.
      // b59.31: the wake is per-level (1.2s + 0.1s/level).
      // b59.147 Slipstream/Slip Gate apex: the wake lasts 2× longer (the
      // whole duration, levels included — the player's "clean 2×").
      p.slipT = p.stats.slipstream ? (CFG.slipstream.durBase + (p.stats.slipstream - 1) * CFG.slipstream.durStep) * (this.apex('slipstream') === 'slipgate' ? 2 : 1) : 0;
      // b59.31 Blade Dash/Momentum Dash apex: the dash is a kill-rhythm
      // beat — it earns a Kill Momentum stack (worth something only with the
      // card, which is why the ASCEND screen tags it "needs Kill Momentum").
      // QA b59.31: arm the expiry clock, or the stack decays the same frame.
      if (this.apex('phase') === 'drift') {
        p.momentumN = Math.min(CFG.momentum.maxStacks, p.momentumN + 1);
        if (p.momentumT <= 0) p.momentumT = CFG.momentum.decay;
      }
      // b59.31 Seismic Dash: the dash sends a shockwave through the ground —
      // 1× shot damage + a 1s slow at your feet. Apexes: Stomp (stun 0.35s),
      // Faultline (b59.136, player-picked — a crack line through your feet;
      // Shatter retired with Gravity Well), Tremor (slowed take +10%).
      if (p.stats.seismic > 0) {
        const R = 120 + (p.stats.seismic - 1) * 8;
        const slowF = Math.min(0.8, 0.35 + (p.stats.seismic - 1) * 0.02);
        // b59.51 (player): the wave rolls out of BOTH bodies — each foot is
        // first-class. One tremor, one shake: the pair stomps once.
        for (const b of [p, p.echo && p.echo.alive ? p.echo : null]) {
          if (!b) continue;
          for (const e of this.enemies) {
            if (e.dead || e.boss) continue;
            if (dist2(b.x, b.y, e.x, e.y) <= (R + e.radius) ** 2) {
              this.damageEnemy(e, p.stats.damage, false);
              e.slowT = Math.max(e.slowT || 0, 1);
              e.slowF = Math.max(e.slowF || 0, slowF);
              if (this.apex('seismic') === 'stomp') e.stunT = Math.max(e.stunT || 0, 0.35);
              // b59.31 FE: Tremor COMPOUNDS — each wave hit stacks (+10%
              // each, max 3) so a dash-rhythm build feels the rhythm, and
              // the mark is drawn (render.js).
              if (this.apex('seismic') === 'tremor') {
                e.tremorN = Math.min(3, (e.tremorN || 0) + 1);
                e.markT = 2;
              }
            }
          }
          burst(this, b.x, b.y, '#e8b070', 14, 260, 0.4);
          // b59.50 (device: "no indicator for the player doing shockwave
          // dash"): the wave is DRAWN — a ring blooming out of the feet at
          // the wave's own radius (the Warden's grammar, player's side).
          this.dashShocks.push({ x: b.x, y: b.y, r: R, t: 0.35 });
          // b59.136 Faultline: the wave leaves a crack line through the
          // dashing body's feet, along the dash direction (the update
          // loop above is what bites — 1× shot, once per creature,
          // bosses exempt).
          if (this.apex('seismic') === 'faultline') {
            const dAng = moving ? Math.atan2(my, mx) : p.facing;
            this.dashFaults.push({ x: b.x, y: b.y, ang: dAng, t: CFG.seismic.fault.dur, hit: new Set() });
          }
        }
        this.addShake(5);
      }
      p.dashDir = moving ? { x: mx, y: my } : { x: Math.cos(p.facing), y: Math.sin(p.facing) };
      // b59.147 Slipstream/Wake Current: the dash's PATH is the current's
      // pull line — from where the dash started to where it ends (the dash
      // is a straight burst: stats.speed × dash.speedMul for dashT). A new
      // dash replaces it (and re-arms the wake).
      p.wakeTrail = {
        x1: p.x, y1: p.y,
        x2: p.x + p.dashDir.x * p.stats.speed * CFG.dash.speedMul * p.dashT,
        y2: p.y + p.dashDir.y * p.stats.speed * CFG.dash.speedMul * p.dashT,
      };
      // b59.148 Emberwake (deep): the dash's path BURNS for 4s.
      // b59.157 (device: "it appears before you dash has finished — make it
      // appear progressively, like a real trail"): the trail GROWS with the
      // dash — it starts at zero length at the feet and its far end is the
      // body, every frame, until the dash ends. (Wake Current's pull line
      // keeps the full predicted path — it's a field, not the visible trail.)
      if (p.stats.emberwake) {
        this.dashEmbers.push({ x1: p.x, y1: p.y, x2: p.x, y2: p.y, t: CFG.deep.emberwake.dur, growing: true });
      }
      // b59.112: i-frames last the WHOLE dash (+0.02 keeps the base 0.18s —
      // a longer dash is invincible longer, the card's promise). Rephase
      // apex: the phase LINGERS 0.4s after the dash ends.
      p.invuln = Math.max(p.invuln, p.dashT + 0.02 + (this.apex('phase') === 'rephase' ? 0.4 : 0));
      this.audio.play('dash');
      this.addShake(3);
      // Flare Dash: at 40+ glow the dash IS a flare (reuses the flare ring
      // visual). Burning 20 (FE b48: 30 made a stashed player eject out of
      // OVERDRIVE — the old tripwire in new clothes): 80+ stays lit,
      // spending near the notch still pays.
      // b59.31 Flare Dash/Kindle apex: every dash is a flare, free of glow.
      p.dashBig = !!p.stats.dashFlare && (this.apex('flaredash') === 'kindle' || this.glow >= 40);
      if (p.dashBig) {
        // b59.31: max 10 — the drive cost drops 20 → 11 across the levels.
        const F = CFG.flareDash;
        const cost = this.apex('flaredash') === 'kindle' ? 0 : Math.max(F.minCost, F.baseCost - (p.stats.dashFlare - 1) * F.costStep);
        this.gainGlow(-cost);
        this.flareRing = 0;
      }
      // Delayed Fuse (b57 player idea): the dash leaves a bomb at its origin.
      // You've already gone — the floor where you WERE is now live for 3s.
      if (p.stats.dashBomb) {
        const D = CFG.dashBomb, n = p.stats.dashBomb;
        // b59.31 Delayed Fuse apexes: Artillery (+200 dmg, +100 radius),
        // Shrapnel (×2 scatter), Timed Fuse (half the fuse).
        const AB = this.apex('dashbomb');
        const fuse = D.fuse * (AB === 'timedfuse' ? 0.5 : 1);
        const bomb = (x, y) => {
          if (this.bombs.length >= D.maxLive) this.bombs.shift(); // the oldest burns out
          this.bombs.push({
            x, y, fuse, fuseMax: fuse, // fuseMax: the render's countdown (R59)
            // b59.160 (the REAL bug under the b59.157 "lingering circle"
            // report — device: "the enemy's white attack line, then the
            // bomb ring draws white; the red line, then the ring draws
            // red — the attack is nowhere near the bomb"): phase was never
            // initialised, so the first update tick's `b.phase += …`
            // produced NaN. NaN made the render's withAlpha(…) emit
            // "rgba(255,243,196,NaN)" — an INVALID colour, which the
            // canvas silently IGNORES: the assignment never happens and
            // the ring strokes with whatever strokeStyle the LAST stroke
            // anywhere in the frame left on the canvas (the Warden's red
            // charge, a white flash line, the band's gradient — the
            // colour travels through ctx state, not through space).
            // Dark/transparent leftovers = the ring "culled" everywhere
            // except over bright things; bright leftovers = the ring
            // "lingering" in the enemy's colour. The fuse ring was immune
            // (its alpha comes from fuse, not phase) — the one ring that
            // always showed.
            phase: 0,
            radius: D.radius + (n - 1) * D.radiusStep + (AB === 'artillery' ? 100 : 0),
            dmg: D.dmg + (n - 1) * D.dmgStep + (AB === 'artillery' ? 200 : 0),
            kb: D.knockback * (AB === 'shrapnel' ? 2 : 1),
          });
        };
        bomb(p.x, p.y);
        // b59.159 (device: "an indicator that should have disappeared has
        // remained, coloured in the ember colours"): the bomb and
        // Emberwake's trail are born at the SAME spot (the dash origin),
        // and the trail outlives the fuse — after the blast, the band's
        // white-hot head sat on the dead bomb's spot. Tie them so the
        // detonation can eat the trail's head (see detonateBomb). The echo
        // bomb (pushed next) carries no band — there is no trail there.
        const eb = this.dashEmbers[this.dashEmbers.length - 1];
        if (eb) this.bombs[this.bombs.length - 1].band = eb;
        // b59.51 (player): the echo dashes too — the floor it WAS is live too.
        if (p.echo && p.echo.alive) bomb(p.echo.x, p.echo.y);
      }
      // (b57 late cut: Phantom and Hunt Mark are retired — the player wanted
      // the dash kept simple. It now owns exactly three effects: the dash
      // itself (Flare Dash), the floor it arms (Delayed Fuse), and the
      // wake it leaves (Slipstream).)
    }

    let tvx, tvy;
    if (p.dashActive) {
      p.dashT -= dt;
      tvx = p.dashDir.x * p.stats.speed * CFG.dash.speedMul;
      tvy = p.dashDir.y * p.stats.speed * CFG.dash.speedMul;
      p.trailT -= dt;
      if (p.trailT <= 0) { p.trailT = CFG.dash.trailEvery; p.trail.push({ x: p.x, y: p.y, life: 0.35 }); }
      if (p.dashT <= 0) {
        p.dashActive = false; p.dashBig = false;
        // b59.33 Afterstep: the armed window OPENS when the burst ends —
        // "after you dash, you have 1 second to dash again."
        if (p.dashChainPending) { p.dashChainPending = false; p.dashChainT = CFG.afterstep.window; }
      }
    } else {
      // Slipstream (b59.28): while the wake lives, plain movement runs at
      // 1.3× — the dash's payoff is the seconds AFTER it.
      // b59.28 (FE act): the Glacier's frost patches drag your feet — plain
      // movement inside one runs at slowMul (0.55). No damage (the room
      // remembers, it does not bite); DASHING stays free — the counter
      // costs the dash you already pay.
      let sp = p.stats.speed;
      // b59.38 (myth): THE IDOL'S GAZE — rooted: the feet are stone for
      // `rootT` (the dash branch above is unaffected — dash is the break).
      if (p.rootT > 0) sp = 0;
      // b59.157 (player ruling): the +X% speed bonuses ADD — Slipstream's
      // +30%/+2% per level and War Drum's +25% used to compound (1.3 ×
      // 1.25 = 1.625; now 1.55). The hazard slows (the Glacier's chill)
      // and the world's ×N (the rink's 2×) stay multiplicative outside.
      sp *= (1 + (p.slipT > 0 ? CFG.slipstream.speedBase - 1 + (p.stats.slipstream - 1) * CFG.slipstream.speedStep : 0) + (this.warDrum ? 0.25 : 0)) * this.chillFactor(p);
      // b59.135 (player, device: "the ice floor should also DOUBLE the
      // player's normal movement speed to really make it felt"): the rink
      // is FAST as well as slippery — a 2× top speed you can barely brake.
      // The DASH keeps its own committed speed (the same grammar as the
      // grip branch below: the counter costs the dash you already pay).
      // (undefined-safe: `undefined > 0` is false — off-campaign ice is 1×)
      if (this.iceT > 0 && !p.dashActive) sp *= CFG.warden.acts.stillness.iceSpeed;
      tvx = mx * sp;
      tvy = my * sp;
    }
    // R46 PLAYER CALL: the ramp into speed felt floaty on the device —
    // rate 16 → 22 (95% of target in ~140ms instead of ~190ms).
    // b59.53 (player: "make the floor visually and physically slippery"):
    // on the Stillness' ICE the grip goes — the approach to your target
    // velocity slows to iceDamp (95% in ~750ms instead of ~140ms): you
    // GLIDE, you overshoot, you can't stop on a dime. The DASH keeps its
    // commitment (the counter stays crisp — the cost is the dash you
    // already pay, same grammar as the Glacier patches and the well).
    // (undefined-safe: a fresh game never initializes iceT, and
    // `undefined <= 0` is false — that would glide the WHOLE campaign)
    const grip = (p.dashActive || !(this.iceT > 0)) ? 22 : CFG.warden.acts.stillness.iceDamp;
    p.vx = damp(p.vx, tvx, grip, dt);
    p.vy = damp(p.vy, tvy, grip, dt);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    // b59.157 Emberwake: the trail's far end IS the body — it grows with
    // the dash, never ahead of it (the "train" is gone). The flag drops on
    // the frame the burst ends (the body still moves at dash speed that
    // frame, so the trail reaches the true end).
    if (p.stats.emberwake && this.dashEmbers.length) {
      for (const b of this.dashEmbers) {
        if (b.growing) {
          b.x2 = p.x; b.y2 = p.y;
          if (!p.dashActive) b.growing = false;
        }
      }
    }
    // b59.25 (FE act): THE STAR FALLS — the well bends YOU. A weak, slow
    // current, strongest at the star's near side, gone at its radius; the
    // well itself NEVER damages (the room does: drift into the star, a
    // charge line, the swarm). INVARIANT (the fairness guarantee): the
    // near-side drift (150 px/s) is under your own 290, so holding the
    // stick directly away from the star always wins — you're swimming
    // upstream, not losing your movement. DASHING puts you fully outside
    // the current: the counter costs the dash you already pay.
    if (this.wellSource && !p.dashActive) {
      const w = this.wellSource;
      const dx = w.x - p.x, dy = w.y - p.y;
      const d = Math.hypot(dx, dy);
      // b59.139 (device: "I stood still and it did nothing ... it should
      // cover full arena"): the fixed 460 circle was a HOLE in the room —
      // the arena runs ~493 wide and the star sits wherever the fight
      // left it, so the far side was often outside the well entirely, and
      // the linear falloff bled to ~0 at the edge. The well now spans the
      // WHOLE ROOM (2× arena radius = rim-to-rim from any star position)
      // and the falloff flattens (40% at the far rim): standing still is
      // never safe anywhere, and holding the stick straight away still
      // always wins (200 < 290, everywhere).
      const R = this.arena ? this.arena.r * 2 : CFG.warden.acts.well.radius;
      if (d > 1 && d < R && (w.wellAmt || 0) > 0) {
        const f = CFG.warden.acts.well.force * (1 - 0.6 * (d / R)) * w.wellAmt;
        p.x += (dx / d) * f * dt;
        p.y += (dy / d) * f * dt;
      }
    }
    // The arena rim (R41): a hard wall, no bounce — kiting ends here. A
    // dash can overshoot the rim; the clamp simply brings you back.
    if (this.arena) {
      const a = this.arena;
      const dx = p.x - a.x, dy = p.y - a.y;
      const d = Math.hypot(dx, dy);
      const rim = a.r - p.radius;
      if (d > rim) { p.x = a.x + (dx / d) * rim; p.y = a.y + (dy / d) * rim; }
    }
    // b59.32 Simulacrum (QA B3): the ONE sync site — unconditional, after
    // movement + the rim clamp, before firing and contacts ever read the
    // position. The two gated call sites (updateFiring / handleContacts)
    // were skipped during a Crown-dash, leaving the echo 100px behind for
    // the dash's duration.
    this.syncEcho();
    if (p.hurtT > 0) p.hurtT -= dt; // b59.33: the main's half of the split bar
    if (p.echo && p.echo.alive && p.echo.hurtT > 0) p.echo.hurtT -= dt; // the echo's half
    if (moving) p.facing = Math.atan2(my, mx);
    for (const g of p.trail) g.life -= dt;
    p.trail = p.trail.filter((g) => g.life > 0);

    if (p.dashCd > 0) p.dashCd -= dt;
    if (p.dashChainT > 0) p.dashChainT -= dt; // b59.33 Afterstep: the follow-up window
    if (p.slipT > 0) p.slipT -= dt;
    if (p.invuln > 0) p.invuln -= dt;
    if (p.rootT > 0) p.rootT -= dt; // b59.38: the GAZE's root runs out
    if (p.hurtChainT > 0) { p.hurtChainT -= dt; if (p.hurtChainT <= 0) p.hurtChain = 0; }
    // b59.31 transient windows: frenzy / berserk / riot / xp-echo all
    // burn down here.
    if (p.frenzyT > 0) p.frenzyT -= dt;
    if (p.berserkT > 0) p.berserkT -= dt;
    if (p.riotT > 0) p.riotT -= dt;
    // b59.31 Kill Momentum: one stack expires every 2s after the last kill
    // (the streak cools, it doesn't cliff). The Echo Kill apex detonates the
    // lost stacks in a ring as they fall.
    if (p.momentumN > 0) {
      p.momentumT -= dt;
      if (p.momentumT <= 0) {
        p.momentumT = CFG.momentum.decay;
        p.momentumN--;
        if (this.apexChosen.momentum === 'echo' && p.stats.momentum > 0) {
          // one stack is falling — the ring carries that one stack's worth
          // of bonus damage (stackDmg × level, on base weapon damage).
          const R = 120, D = p.stats.damage * CFG.momentum.stackDmg * p.stats.momentum;
          for (const o of this.enemies) {
            if (o.dead) continue;
            const dx = o.x - p.x, dy = o.y - p.y;
            if (dx * dx + dy * dy <= (R + o.radius) ** 2) this.damageEnemy(o, D, false);
          }
          this.flash(0.08, '#ffd9a0');
          burst(this, p.x, p.y, '#ffd9a0', 10, 240, 0.35);
        }
      }
    }
  }

  // The "beacon": a rolling kill streak that makes good play feel like power.
  updateCombo(dt) {
    if (this.streak > 0) {
      this.streakT += dt;
      // b59.31 Relentless (deep): the timer is gone — the beacon never
      // fades to time (nor to hits, see damagePlayer).
      if (this.streakT > CFG.combo.window && !this.player.stats.relentless) this.streak = 0;
    }
    this.streakMult = Math.min(1, this.streak * CFG.combo.perKill);
    // b59.125: the beacon's score-per-second is retired with the score —
    // the beacon keeps its damage bonus and glow, it just stops paying
    // in points.
    // b59.31 War Drum (deep): the flag — the drums play while a Warden lives.
    this.warDrum = !!this.player.stats.warDrum && this.enemies.some((e) => e.kind === 'warden' && !e.dead);
  }

  // Glow: light is power (R48). Feed it with kills and motes; at
  // overdriveAt and above you are in OVERDRIVE and your light hits +20%.
  // Below: nothing. No heal, no lost-sight, no blind Warden.
  // b59.31 Glow Capacitor/Bank apex: the meter's cap grows by 20.
  glowCap() { return CFG.glow.max + (this.apexChosen.capacitor === 'bank' ? 20 : 0); }
  // b59.31: which apex (if any) was chosen for a card. `null` = none yet.
  apex(cardId) { return this.apexChosen[cardId] || null; }
  updateGlow(dt) {
    const G = CFG.glow;
    // Hard Light (deep card): the light never fades — the economy stops being
    // a clock and becomes a ledger (bank it, spend it).
    // b59.31 Fever/Sustained apex: while OVERDRIVE the meter burns half as fast.
    // b59.31 FE P0: Sustained fades 25% slower (was 50%) — with Supercharge
    // the old value made OVERDRIVE permanent and deleted the meter.
    const decay = (this.player.stats.hardlight ? 0 : G.decay) * (this.overdrive && this.apex('fever') === 'sustained' ? 0.75 : 1);
    this.glow = clamp(this.glow - decay * dt, 0, this.glowCap());
    // b59.31 Capacitor/Feed apex: while OVERDRIVE, the banked light mends.
    if (this.overdrive && this.apexChosen.capacitor === 'feed')
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 1 * dt);
    // Crossing INTO overdrive: the threshold is a payoff moment — a soft tick
    // on the way up (b57: First Light's crossing-burst is gone with the card;
    // the state itself keeps its one honest sound).
    const nowOD = this.glow >= G.overdriveAt;
    if (nowOD && !this.overdrive) this.audio.play('overdrive');
    this.overdrive = nowOD;
  }
  gainGlow(v) { this.glow = clamp(this.glow + v, 0, this.glowCap()); }

  // b59.41 Sap (the lifesteal rework): how much HP ONE collected mote
  // heals — the flat stat (+1 per level). b59.97: Sap is a PASSIVE (max 5,
  // no branch), so the Thirst / Blood Debt apex scaling is cut; b59.93
  // already cut the ×worth scale. Returns 0 when the card isn't built
  // (the common case: no work per mote).
  // b59.169 Sap rework: the red mote's two dials, derived from the level —
  // chance 0 (no card) / 10 / 15 / 20 / 25 / 30%, heal 1..5 HP.
  hpMoteChance() {
    const l = this.player.stats.hpMoteLvl || 0;
    return l > 0 ? 0.05 * (l + 1) : 0;
  }
  hpMoteHeal() {
    return this.player.stats.hpMoteLvl || 0;
  }
  flare() {
    const F = CFG.glow.flare;
    const p = this.player;
    const R = F.radius;
    this.flash(0.22, '#fff3c4');
    this.addShake(6);
    this.hitstop = Math.max(this.hitstop, 0.09); // the burst holds a beat
    this.flareRing = 0;
    this.audio.play('flare');
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * TAU;
      spawnParticle(this, p.x, p.y, '#fff3c4', 3, F.radius / 0.4, 0.4, a, 0.05);
    }
    for (const e of this.enemies) {
      if (e.dead) continue;
      const d = dist(e.x, e.y, p.x, p.y);
      if (d < R + e.radius) {
        const nx = (e.x - p.x) / (d || 1), ny = (e.y - p.y) / (d || 1);
        e.kbx += nx * F.knockback; e.kby += ny * F.knockback;
        this.damageEnemy(e, F.dmg);
      }
    }
  }

  // b59.51 (player): the echo is a first-class body — "your HP is low"
  // checks (Death Throes, Ember Dash) read TRUE when EITHER body is wounded.
  bodyLow(frac) {
    const p = this.player;
    if (p.hp > 0 && p.hp < p.maxHp * frac) return true;
    const ec = p.echo;
    return !!(ec && ec.alive && ec.hp < ec.maxHp * frac);
  }

  // b59.127 (player): the base dash hit is retired — dashing phases
  // (scatter, no damage); the strike is card-owned (flare, the Deadly Edge
  // / Ember Dash apexes, the Deep Slam exchange).
  // b59.51 (player): with Simulacrum the dash is BOTH bodies' dash — the
  // edge hit, the flare, and the Nova Step detonation all run around each
  // body, each with its own hit ledger and its own once-per-dash gate.
  dashHit() {
    const p = this.player;
    if (!p.dashActive || !p.dashHit) return;
    const big = !!p.dashBig; // Flare Dash: wider reach, its own strike
    // (b57: Wide Cut's while-BRIGHT wider dash is gone with the card rework —
    // the dash is its own tool again; Flare Dash owns the "big dash" lane.)
    // b59.31: max 10 — the flare's reach and damage grow per level.
    const F = CFG.flareDash;
    // b59.156: the Embers +40 reach is retired (the slot is now The Path's lane);
    // the flare's per-level reach is the base + reachStep.
    const reach = p.radius + (big ? F.baseReach + (p.stats.dashFlare - 1) * F.reachStep : 18);
    // b59.148 (player): the dash's pushes are all RETIRED — the base
    // body-check (340) with the b59.127 base hit, and the flare's shove
    // (620) the same build (undocumented). The dash is a pure phase: it
    // touches nothing except its card-owned STRIKES (Flare Dash's flare,
    // Nova Step's detonation, the Deadly Edge / Ember Dash apexes, and the
    // Deep Slam deep card). Those strikes were multipliers on the retired
    // base, so they are re-based as their OWN strikes and the card text now
    // says exactly what the card adds (the b59.124 Long Dash lesson):
    // Deadly Edge 3× vs below-half-HP (was 1.5×2.5 = 3.75×), Ember Dash 2×
    // while lit (was 1.5×1.5 = 2.25×).
    // b59.31 Flare Dash/Inferno apex: the flare burns twice as hot.
    const flareDmg = F.baseDmg + (p.stats.dashFlare - 1) * F.dmgStep;
    const bodies = [p, p.echo && p.echo.alive ? p.echo : null].filter(Boolean);
    for (const b of bodies) {
      const hits = b === p ? p.dashHit : (b.dashHit || (b.dashHit = new Set()));
      // b59.156 Flare Dash/The Path: the player's flare owns the WHOLE LANE —
      // its zone is the capsule from the dash's origin to its current position,
      // not just the circle around it. (The echo keeps a point zone; its path
      // is the player's offset a fixed distance away.)
      const path = this.apex('flaredash') === 'thepath' && big && b === p;
      for (const e of this.enemies) {
        if (e.dead || hits.has(e)) continue;
        let inZone;
        if (path) {
          const sx = p.x - p.dashX0, sy = p.y - p.dashY0;
          const L2 = sx * sx + sy * sy || 1;
          const t = Math.max(0, Math.min(1, ((e.x - p.dashX0) * sx + (e.y - p.dashY0) * sy) / L2));
          const cx = p.dashX0 + t * sx, cy = p.dashY0 + t * sy;
          const ddx = e.x - cx, ddy = e.y - cy;
          inZone = ddx * ddx + ddy * ddy <= (e.radius + reach) ** 2;
        } else {
          const dx = e.x - b.x, dy = e.y - b.y;
          inZone = dx * dx + dy * dy <= (e.radius + reach) ** 2;
        }
        if (inZone) {
          hits.add(e);
          // b59.127: the strike, card-owned. The flare's own number (Inferno's
          // 2× is retired with the slot → Gather), plus Deadly Edge (below-half-HP
          // only) plus Ember Dash (the lit furnace).
          let mul = big ? flareDmg : 0;
          if (this.apex('phase') === 'deathedge' && e.hp < e.maxHp * 0.5) mul += 3;
          if (this.apex('furnace') === 'emberdash' && this.bodyLow(0.5)) mul += 2;
          // scales with your weapon, so it never becomes the flat "safe" answer
          if (mul > 0) this.damageEnemy(e, p.stats.damage * mul);
          if (mul > 0) {
            e.hitFlash = 1; spawnParticle(this, e.x, e.y, e.color, 3, 220, 0.3);
            // b59.156 Flare Dash/Gather: the flare DRAGS the struck creature
            // toward you (a pull, not a shove — knockback toward the player).
            if (this.apex('flaredash') === 'gather' && !e.boss) {
              const gdx = p.x - e.x, gdy = p.y - e.y;
              const gd = Math.hypot(gdx, gdy) || 1;
              e.kbx += (gdx / gd) * 240; e.kby += (gdy / gd) * 240;
            }
          }
        }
      }
    }
    // b59.31 Nova Step (deep card): the dash DETONATES — a wide nova of 6×
    // shot damage. The dash cooldown is the rate limit; skill is the aim.
    // dashHit() ticks EVERY frame of the dash, so the burst is gated to
    // once per dash (FE round 3: ungated it shipped ~10× per dash).
    // b59.51 (player): each body detonates on its OWN gate — two dashes,
    // two bombs.
    const NS = CFG.deep.novaStep;
    for (const b of bodies) {
      if (!p.stats.novaStep) break;
      const fired = b === p ? p.novaFired : (b.novaFired || false);
      if (fired) continue;
      if (b === p) p.novaFired = true; else b.novaFired = true;
      for (const e of this.enemies) {
        if (e.dead) continue;
        if (e.kind === 'warden' && e.state === 'cloak') continue; // the cloaked Deep One is a ghost
        const dx = e.x - b.x, dy = e.y - b.y;
        if (dx * dx + dy * dy <= NS.radius * NS.radius) {
          this.damageEnemy(e, p.stats.damage * NS.dmgMul);
          const d = Math.hypot(dx, dy) || 1;
          e.kbx += (dx / d) * NS.knockback;
          e.kby += (dy / d) * NS.knockback;
          e.hitFlash = 1;
          spawnParticle(this, e.x, e.y, e.color, 4, 260, 0.35);
        }
      }
    }
  }

  // Ward (b57 rework of Repulsor): a shield that absorbs the NEXT hit, then
  // recharges. Defensive tempo, not an aura — the swarm still comes; you
  // choose the moment you let it touch you.
  updateWard(dt) {
    const p = this.player, n = p.stats.ward;
    if (!n || p.wardUp) return;
    p.wardT -= dt;
    if (p.wardT <= 0) {
      p.wardUp = true;
      // b59.31 Ward/Bastion apex: the shield takes TWO hits before it pops.
      p.wardHitsLeft = (this.apexChosen.ward === 'bastion') ? 2 : 1;
      this.audio.play('ward'); // the shield snaps back up — heard, not just seen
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
          // b59.42 (player): the dissolve is NORMAL motes now — the white
          // "relight" look read as "what is that?", and picking one up felt
          // like nothing happened. Same value (2), same glow feed, same cap
          // — only the special paint is gone.
          this.motes.push({ x: e.x, y: e.y, vx: rand(-50, 50), vy: rand(-50, 50), value: 2, radius: 6, color: CFG.palette.mote, bob: rand(0, TAU) });
          dropped++;
        }
      }
    }
    this.enemies = this.enemies.filter((e) => !e.dead);
    this.addShake(14);
    this.flash(0.26, CFG.palette.mote);
  }

  // Portal acts (R39; R57 forked): the descent. Unclaimed light follows you
  // — motes convert to XP, nothing is left behind. The gate you walked into
  // CHOSE the world (it was offered only if not yet visited — pickTheme is
  // the all-worlds-seen fallback, not the norm), and the 90s heartbeat
  // restarts: the next Warden arrives at the 90s mark of the new depth.
  descendPortal(pt) {
    // b59.103: the FINALE gate — the way OUT, not down. Same door, same
    // walk, opposite direction: the run ends where the run ends, on the
    // player's feet, and the end screen reads 'SURFACED', not 'died'.
    if (pt.theme === 'surface') { this.surface(); return; }
    const from = this.theme;
    for (const m of this.motes) if (!m.dead) this.gainXp(m.value);
    this.motes = [];
    this.depth++;
    this.depthTime = this.time; // b59.125: the ledger's time = when you first REACHED this depth
    this.theme = pt.theme;
    this.prevTheme = from;
    this.worldPath.push(this.theme); // the descent adds a place to the route
    this.portals = [];
    this.arena = null; // the room ends when you walk through the door (R41)
    // b59.27 (QA MINOR-1): the crack IS this room's floor — the tear (and
    // its hiss) ends with the room; it never burns the next world's floor
    if (this.cracks) for (const c of this.cracks) if (c.hissStop) c.hissStop();
    this.cracks = [];
    this.chillZones = []; // b59.28: the frost is this room's floor too — it never drags the next world's feet
    this.aoeRings = []; // b59.155: the blast tells don't carry through the door either
    // b59.139 (device: "No projectile / bomb / enemy should continue
    // through portal load"): the door ends the WORLD — the old depth's
    // bodies, shots, and fuses die with it, so the next world opens on a
    // clean field (its first seconds are its own). The kin (the friend)
    // rides on the player and is untouched.
    this.enemies = [];
    this.projectiles = [];
    this.bombs = [];
    this.dashFaults = []; // b59.136's fault lines are this world's floor too
    this.dashEmbers = []; // b59.148: the embers die with their world (the b59.139 portal rule)
    // b59.112 (device: "the copy … can't enter the portal"): the descent is
    // a PAIR event — the gate swallows both bodies. The pair straddles the
    // gate centre (the 0.3s flash is the beat that covers the reposition);
    // the echo re-glues at its offset the next frame, in the new world.
    // No echo: nothing moves (the walk-in position IS the descent).
    {
      const p2 = this.player;
      if (p2.echo && p2.echo.alive) {
        p2.x = pt.x - CFG.deep.simulacrum.offset / 2;
        p2.y = pt.y;
        this.syncEcho();
      }
    }
    this.depthTimer = 0;
    this.recomputeScale();
    const d = this.director;
    d.bossDownAt = 0; // rhythm re-key: the new depth opens in the exhale
    d.sieged = false; // (x0.5 for 12s), builds through surge + the one siege,
    d.siegeT = 0;     // b59.128: the rate wall resets with the window
    d.bossWas = false; // and ends on the Warden at the 90s mark
    d.timer = CFG.spawn.initialDelay;
    this.flash(0.3, this.depthColor());
    this.addShake(12);
    this.audio.play('descent');
    // (b59.122: the deep's moment moved off the door and onto the KILL —
    // see the Warden's death block. Descent is descent; the deep speaks
    // when its Warden falls.)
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
  // R56 PLAYER CALL (device): the old ring (70-115px) sat INSIDE the magnet
  // pull, so the opening motes vacuumed into the player before the first
  // input. Now an ELLIPSE matched to the visible field (360x800 viewport:
  // 180 half-width, 400 half-height), OUTSIDE the base magnet (90 after the
  // R56 120→90 drop): every mote is on screen at spawn, but the player has
  // to WALK to it — the first seconds are a tiny "go collect" beat, not
  // free XP.
  dropWarmupMotes() {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + rand(-0.3, 0.3);
      const rx = 150 + rand(0, 15); // < 180 half-width: on screen, > magnet+20
      const ry = 200 + rand(0, 80); // < 400 half-height: on screen
      this.motes.push({ x: this.player.x + Math.cos(a) * rx, y: this.player.y + Math.sin(a) * ry, vx: 0, vy: 0, value: 1, radius: 6, color: CFG.palette.mote, bob: rand(0, TAU) }); // R59.4 (device): "the motes are too small" — 4 → 6
    }
  }

  updateFiring(dt) {
    const p = this.player;
    if (p.absentT > 0) return; // Remembered: no worm, no light
    // (b59.112: Crown of Light is retired — its deep slot is Wadded Shot,
    // which keeps the gun and fuses the salvo in fireSalvo.)
    // b59.32 Simulacrum: keep the second body glued beside the main
    // ("move together") before anything aims or fires off its position.
    const ec = p.echo;
    const target = this.nearestTarget();
    if (!target) { this.fireT = 0; if (ec && ec.alive) ec.fireT = 0; return; }
    this.fireT += dt;
    // Fever: a while-OVERDRIVE bonus — +15% pulse rate per level.
    // b59.31 Momentum/Frenzy apex: at max stacks, +25% fire rate for 3s.
    // b59.31 Slipstream/Wake Field: +25% inside a dash wake (b59.147: 15 → 25, player).
    // (Long Shot/Overwatch retired b59.150: the apex slot is Long Barrel.)
    // (Rapid Pulse is passive-tier — fire-rate scaling with no branch.
    // b59.100: Gilded Feast/Feast Frenzy is retired with the card.)
    // b59.31 Death Throes (deep): below 10% HP the trigger works +30% faster.
    // b59.157 (player ruling): the +X% rate bonuses ADD — Frenzy +25% then
    // Wake Field +25% is ×1.5, not ×1.25 × ×1.25.
    const rateBonus = (p.frenzyT > 0 && this.apexChosen.momentum === 'frenzy' ? 0.25 : 0)
      + (p.slipT > 0 && this.apex('slipstream') === 'wakefield' ? 0.25 : 0)
      + (p.stats.deathThroes && p.hp > 0 && p.hp < p.maxHp * 0.1 ? 0.3 : 0)
      + (this.overdrive ? 0.15 * p.stats.overdrivePulse : 0);
    const interval = 1 / (p.stats.fireRate * (1 + rateBonus));
    let guard = 0;
    while (this.fireT >= interval && guard++ < 4) {
      this.fireT -= interval;
      this.fireSalvo(target);
    }
    // b59.32 Simulacrum (player: "they should target independently"): the
    // echo has its OWN trigger and aims at its OWN nearest threat — a second
    // gun with the same cards, hunting the body next to it.
    if (ec && ec.alive) {
      const et = this.nearestTarget(ec.x, ec.y);
      if (et) {
        ec.fireT += dt;
        let g2 = 0;
        while (ec.fireT >= interval && g2++ < 4) {
          ec.fireT -= interval;
          this.fireSalvo(et, ec.x, ec.y);
        }
      } else ec.fireT = 0;
    }
  }

  // b59.32 Simulacrum: the second body mirrors the main at a fixed offset —
  // one input, two bodies. QA B3: the ONE call site is updatePlayer, right
  // after movement + the rim clamp — every consumer (firing, contacts,
  // render) then reads a fresh position.
  syncEcho() {
    const p = this.player;
    const ec = p.echo;
    if (ec && ec.alive) { ec.x = p.x + CFG.deep.simulacrum.offset; ec.y = p.y; }
  }

  // -------------------------------------------------------------------------
  // b59.134 companions: the Friend (a rear-arc trailer that rides your dash)
  // and the Moons (a solid ring that bites the swarm).
  // -------------------------------------------------------------------------
  // b59.145: the friend's three apexes (Taunt Cry, Marksman, Shell Fire)
  // change WHAT HIS SHOTS DO and WHO THE ROOM FACES — none touches the
  // dials, so the dials are the plain table again.
  kinMaxHp() {
    const K = CFG.kin, s = this.player.stats;
    return K.hpBase + (s.kin - 1) * K.hpStep;
  }
  kinDmgMul() {
    const K = CFG.kin, s = this.player.stats;
    return K.dmgBase + (s.kin - 1) * K.dmgStep;
  }
  kinCost() {
    return CFG.kin.cost;
  }
  // b59.145 Split Shot: the apexes arm the ROUND, not the stats — Rim Shot
  // bounces once off the arena rim, Shotgun triples the damage and caps the
  // range at 300px. (Backfire fires its twin at the shot line itself, where
  // the shot's own angle lives.)
  splitApex(pr) {
    if (this.apex('split') === 'rimshot') pr.arenaBounce = true;
    if (this.apex('split') === 'shotgun') { pr.dmg *= 3; pr.rangeCap = 300; }
  }
  // b59.146: the per-round arming for the player's own gun — the Split
  // apexes, and the Piercing base: a STRAIGHT shot that passes through
  // creatures (the per-creature ledger; Double Tap lifts it to two).
  // Homing is the Seeker's realm — the shot only homes when the Seeker
  // card is built (the synergy: a homing piercing missile).
  armPlayerShot(pr, s, dmgBoost) {
    pr.dmg = s.damage * dmgBoost;
    this.splitApex(pr);
    if (s.pierce > 0) {
      pr.pierceLedger = true;
      pr.hitN = new Map();
      // b59.158 (player, device: "the fan shot homing now? It shouldn't"): the
      // homing-piercing-missile synergy (b59.146) is the SINGLE main shot — the
      // Seeker card builds one focused homing bolt. But with Split (a FAN,
      // projCount > 1) the whole spread was curving, which read wrong. So the
      // base shot(s) only home when there's exactly one of them (the classic
      // main shot); a fan stays a straight spray. The dedicated seeker bolts
      // (fireSalvo, set with seeker:true) are the homing ones regardless.
      pr.homing = s.seeker > 0 && s.projCount === 1;
    }
  }
  trySummonKin() {
    const p = this.player;
    if (this.glow < this.kinCost()) return;
    this.glow -= this.kinCost();
    const K = CFG.kin;
    p.kin = {
      x: p.x - Math.cos(p.facing) * K.spawnDist,
      y: p.y - Math.sin(p.facing) * K.spawnDist,
      radius: K.radius,
      hp: this.kinMaxHp(), maxHp: this.kinMaxHp(),
      alive: true, deadT: 0, fireT: 0, invuln: K.spawnInvuln, hurtT: 0,
    };
    burst(this, p.kin.x, p.kin.y, '#fbb6f2', 14, 180, 0.5); // the friend arrives with a beat
    this.audio.play('deep');
  }
  // The friend's one damage path. He is a friend, not you: his own pool,
  // his own i-frames, no Ward / plating / thorns (the 0.5× dial is his
  // toughness). Dashing carries him through (the dash IS his rescue).
  damageKin(amount, src) {
    const p = this.player, k = p.kin;
    if (!k || !k.alive || k.invuln > 0 || p.dashActive || p.absentT > 0) return;
    k.hp -= amount * CFG.kin.dmgTaken;
    k.hurtT = 0.3;
    k.invuln = CFG.player.invuln;
    burst(this, k.x, k.y, '#fbb6f2', 6, 120, 0.3);
    if (k.hp <= 0) {
      k.alive = false; k.hp = 0; k.deadT = 0;
      burst(this, k.x, k.y, '#fbb6f2', 22, 220, 0.7); // the shatter is a beat you can hear
      this.audio.play('shatter');
    }
  }
  updateCompanions(dt) {
    const p = this.player;
    // --- Moons: the ring (b59.134; b59.144: the shove is GONE) -----------
    // b59.145: the apexes reshape the RING, not the numbers — Lunar Pull
    // (50% faster orbit; the inside of the ring is a 50% slow field, in
    // entities.js), Binary Moons (two half-moons per moon), Far Orbit
    // (double distance). The effective geometry is published on p.moonGeom
    // so the renderer draws exactly what the sim hits (1:1 by construction).
    const n = p.stats.moons;
    const mAp = this.apex('moons');
    if (n) {
      p.moonGeom = {
        count: n * (mAp === 'binary' ? 2 : 1),
        size: CFG.moons.size * (mAp === 'binary' ? 0.5 : 1),
        orbit: CFG.moons.radius * (mAp === 'far' ? 2 : 1),
      };
    }
    if (n && p.absentT <= 0) {
      const M = CFG.moons;
      const mg = p.moonGeom;
      p.moonPhase += M.speed * (mAp === 'lunarpull' ? 1.5 : 1) * dt;
      for (let i = 0; i < mg.count; i++) {
        const a = p.moonPhase + (i / mg.count) * TAU;
        const mx = p.x + Math.cos(a) * mg.orbit, my = p.y + Math.sin(a) * mg.orbit;
        for (const e of this.enemies) {
          if (e.dead) continue;
          if (e.kind === 'warden' && e.state === 'cloak') continue; // the ghost is a ghost
          const rr = mg.size + e.radius;
          const dx = e.x - mx, dy = e.y - my;
          const inR = dx * dx + dy * dy <= rr * rr;
          const touch = e.moonTouch || (e.moonTouch = new Set());
          if (inR) {
            if (!touch.has(i)) {
              touch.add(i); // edge-triggered: re-arms only after the overlap breaks
              this.damageEnemy(e, p.stats.damage); // one shot of damage, no shove
            }
          } else touch.delete(i);
        }
      }
    }
    // --- Friend: the rear-arc trailer ------------------------------------
    const k = p.kin;
    if (p.stats.kin > 0 && !k) this.trySummonKin(); // first summon / the 2s re-summon
    if (!k) return;
    if (!k.alive) {
      const K = CFG.kin;
      const delay = K.respawnDelay * (this.apex('friend') === 'quickheart' ? 0.5 : 1);
      k.deadT += dt;
      if (p.stats.kin > 0 && p.absentT <= 0 && k.deadT >= delay) {
        k.deadT = 0;
        this.trySummonKin(); // fails quietly while the meter can't pay
      }
      return;
    }
    if (p.absentT > 0) return; // Remembered: no worm, no friend — he holds his ground
    k.invuln = Math.max(0, k.invuln - dt);
    k.hurtT = Math.max(0, k.hurtT - dt);
    // b59.145 Friend/Taunt Cry: every 30s the friend SHOUTS — every creature
    // in the room turns on him for 10s (entities.js tauntTarget reads
    // k.tauntT — the master clock; the swarm, the Warden's walk and the
    // Warden's aim-lock verbs all re-aim on him). His 0.5× dial is the whole
    // cost: a shattered friend ends the shout.
    if (this.apex('friend') === 'taunt') {
      k.tauntT = Math.max(0, (k.tauntT || 0) - dt);
      k.tauntCd = (k.tauntCd === undefined ? 30 : k.tauntCd - dt);
      if (k.tauntCd <= 0) {
        k.tauntCd = 30;
        k.tauntT = 10;
        burst(this, k.x, k.y, '#fbb6f2', 16, 220, 0.6); // the shout: a ring of him, gone
        this.audio.play('taunt'); // embellishment — the ring + the heads turning are the cue
      }
    }
    const K = CFG.kin;
    // b59.144 (player: "he should NOT be just stuck to the player"): the
    // friend is FREE — no fixed rear-arc spot. He roams on his own, bound by
    // three rules: (1) RUN FROM the closest enemy — FLEE FIRST (b59.176: the
    // leash used to outrank it, so at the leash edge — where a trailing
    // friend usually is — the "come back" rule won every frame and he walked
    // in place; the projection wall below is the hard cap flee can't break);
    // (2) the LEASH — try to stay within maxDist of you; (3) shoot the
    // closest enemy. A player dash carries him along (same direction, same
    // surge); past teleportDist (3× maxDist) he snaps back to your side.
    const dxP = k.x - p.x, dyP = k.y - p.y;
    const distP = Math.hypot(dxP, dyP);
    const t = this.nearestTarget(k.x, k.y);
    const sp = p.stats.speed; // he moves at your speed — enough to keep the leash
    // A player dash carries him along (same direction as you).
    if (p.dashActive) {
      const ds = p.stats.speed * CFG.dash.speedMul;
      k.x += p.dashDir.x * ds * dt;
      k.y += p.dashDir.y * ds * dt;
    }
    let vx = 0, vy = 0, wsp = 0;
    // b59.176 (player, device: "friend doesn't seem to be running from the
    // Warden"): flee now outranks the leash, and against the Warden his read
    // radius DOUBLES — the big one is the one he should visibly run from.
    const warden = t && t.kind === 'warden';
    const fleeR = warden ? K.fleeR * 2 : K.fleeR;
    if (t && Math.hypot(t.x - k.x, t.y - k.y) < fleeR) {
      // a body on him, he runs (the leash wall below still caps the distance).
      const d = Math.hypot(t.x - k.x, t.y - k.y);
      vx = (k.x - t.x) / (d || 1); vy = (k.y - t.y) / (d || 1);
      wsp = sp;
    } else if (distP > K.maxDist) {
      // the leash: too far — come back, full speed.
      vx = (p.x - k.x) / (distP || 1); vy = (p.y - k.y) / (distP || 1);
      wsp = sp;
    } else {
      // Free roam (no enemies near): a slow meander that HOVERS around the
      // player instead of drift-walking to the hard leash edge. The pure
      // random-walk had no restoring force, so it parked him ON the edge where
      // the meander's jitter read as vibration (b59.158 player, device: "walks
      // to the edge of the range then vibrates when no enemies nearby"). A soft
      // pull back to a home ring (half the leash) keeps him idling near you.
      if (k.wanderA === undefined) k.wanderA = rand(0, TAU);
      k.wanderA += rand(-1, 1) * 2.0 * dt;
      let mvx = Math.cos(k.wanderA), mvy = Math.sin(k.wanderA);
      const home = K.maxDist * 0.5; // comfortable idle ring
      if (distP > home) { // too wide — blend the meander back toward you (f → 1 at the edge)
        const f = Math.min(1, (distP - home) / (K.maxDist - home));
        mvx = mvx * (1 - f) + (p.x - k.x) / (distP || 1) * f;
        mvy = mvy * (1 - f) + (p.y - k.y) / (distP || 1) * f;
      }
      const ml = Math.hypot(mvx, mvy) || 1;
      vx = mvx / ml; vy = mvy / ml;
      wsp = sp * 0.4;
    }
    if (vx || vy) {
      k.x += vx * wsp * dt;
      k.y += vy * wsp * dt;
    }
    // Leash wall: he can't step past maxDist. A PROJECTION (like the arena
    // rim below), not a velocity flip — the old hard leash rule let him
    // overshoot a frame then snap back the next, which read as vibration at
    // the edge. Projecting onto the circle holds him without oscillating.
    const dl = Math.hypot(k.x - p.x, k.y - p.y);
    if (dl > K.maxDist) {
      k.x = p.x + (k.x - p.x) / dl * K.maxDist;
      k.y = p.y + (k.y - p.y) / dl * K.maxDist;
    }
    // Rule 2: shoot the closest enemy (his own trigger at your rate, his aim,
    // your shot power).
    if (t) {
      k.fireT += dt;
      const interval = 1 / p.stats.fireRate;
      if (k.fireT >= interval) {
        k.fireT -= interval;
        const a = angleTo(k.x, k.y, t.x, t.y);
        const pr = makeProjectile(k.x, k.y, a, p.stats, false);
        pr.dmg = p.stats.damage * this.kinDmgMul();
        pr.homing = false; pr.seeker = false; pr.boomerang = 0; // the friend flies straight
        pr.fromFriend = true; // b59.145: the Marksman mark + the Shell Fire burst read this
        this.splitApex(pr);   // b59.145: his shots are your shots (Rim Shot, Shotgun)
        this.projectiles.push(pr);
        if (this.projectiles.length > 400) this.projectiles.splice(0, this.projectiles.length - 400);
      }
    } else k.fireT = 0;
    // the arena rim is a wall for him too
    if (this.arena) {
      const dx = k.x - this.arena.x, dy = k.y - this.arena.y;
      const d = Math.hypot(dx, dy);
      const max = this.arena.r - k.radius;
      if (d > max) { k.x = this.arena.x + (dx / d) * max; k.y = this.arena.y + (dy / d) * max; }
    }
    // Too separated (past 3× the leash): snap back to your side, at the spawn
    // distance behind your heading (the same spot as the summon).
    if (Math.hypot(k.x - p.x, k.y - p.y) > K.teleportDist) {
      k.x = p.x - Math.cos(p.facing) * K.spawnDist;
      k.y = p.y - Math.sin(p.facing) * K.spawnDist;
    }
  }

  nearestTarget(ox, oy) {
    const p = this.player;
    const range = CFG.weapon.aimRange; // R48: full reach in every state — no dim
    const ax = ox !== undefined ? ox : p.x, ay = oy !== undefined ? oy : p.y;
    let best = null, bestD2 = range * range;
    for (const e of this.enemies) {
      if (e.dead) continue;
      if (e.kind === 'warden' && e.state === 'cloak') continue; // the cloaked Deep One is a ghost: auto-fire must not burn bullets on it
      const dx = e.x - ax, dy = e.y - ay;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) { bestD2 = d2; best = e; }
    }
    return best;
  }

  fireSalvo(target, ox, oy) {
    const p = this.player;
    const s = p.stats;
    // b59.32 Simulacrum: a salvo can leave from the second body (its own
    // aim, its own cadence) — origin parameters, main by default.
    const fx = ox !== undefined ? ox : p.x, fy = oy !== undefined ? oy : p.y;
    const base = angleTo(fx, fy, target.x, target.y);
    // Beacon power. The OVERDRIVE +20% is applied centrally in damageEnemy, so
    // fire, dash, nova, flare and thorns all wear it (R48: one source of truth).
    const dmgBoost = 1 + this.streakMult * CFG.combo.maxDamageBonus;
    const n = s.projCount;
    // b59.44 Overload: the 9th shot is a BEAM — when you can pay for it.
    // The counter is game-level: the Simulacrum's second gun feeds the same
    // pool (one worm, one pulse). If the meter can't pay, the shot goes
    // out plain — the cost is the card (feed the meter, the beat comes).
    // b59.50 (player): the counter runs per SHOT, not per projectile — a
    // split/homing volley is ONE shot however many bolts it throws, so the
    // beam's cadence is set by fire rate alone, never by bolt count.
    let beamShot = false, firedBeam = false;
    if (s.overload > 0) {
      const cost = CFG.overload.cost - (s.overload - 1) * CFG.overload.costStep;
      const free = this.overdrive && this.apex('overload') === 'freeburn';
      if ((this.shotN + 1) % CFG.overload.every === 0 && (free || this.glow >= cost)) beamShot = true;
    }
    // b59.112 Wadded Shot (deep, ex-Nova Crown): the whole salvo FUSES into
    // one round — 2× the SUM of every shot's damage (fan + homing) at the
    // sum of their sizes. The gun STAYS: Split feeds it (more shots = a
    // bigger, harder round), Seekers ride in (Hunter doubles their share).
    // The Overload 9th-shot beam is its own weapon — it still fires.
    if (s.wadded) {
      if (beamShot) {
        this.fireBeam(fx, fy, base, s.damage * dmgBoost);
        this.shotN++;
        return;
      }
      // b59.117 (player): the homing bolts ride in at their HALF share
      // (the base bolt is half damage; the Hunter apex restores full) —
      // the fused round counts what the bolts actually carried.
      const seekerShare = this.apex('seeker') === 'hunter' ? 1 : 0.5;
      const count = n + s.seeker;
      const sumDmg = s.damage * dmgBoost * (n + s.seeker * seekerShare);
      const crit = chance(s.crit + (this.overdrive && this.apexChosen.executioner === 'overclock' ? 0.15 : 0));
      const pr = makeProjectile(fx, fy, base, s, crit);
      pr.dmg = sumDmg * CFG.deep.wadded.dmgMul; // 2× the sum of them all
      pr.radius = count * s.projRadius;         // the sum of their sizes
      pr.seeker = false; pr.homing = false;     // one round, straight at the target
      this.projectiles.push(pr);
      this.shotN++; // ONE shot, however many bolts it was
      if (this.apex('range') === 'longfuse') pr.life *= 1.35;
      if (this.projectiles.length > 400) this.projectiles.splice(0, this.projectiles.length - 400);
      this.audio.play('shoot');
      return;
    }
    const from = this.projectiles.length;
    for (let i = 0; i < n; i++) {
      if (beamShot) { this.fireBeam(fx, fy, base, s.damage * dmgBoost); beamShot = false; firedBeam = true; continue; }
      const off = (i - (n - 1) / 2) * CFG.weapon.spread;
      // b59.31 Executioner/Overclock apex: +15% crit chance while OVERDRIVE.
      const crit = chance(s.crit + (this.overdrive && this.apexChosen.executioner === 'overclock' ? 0.15 : 0));
      const pr = makeProjectile(fx, fy, base + off, s, crit);
      this.armPlayerShot(pr, s, dmgBoost); // b59.146: Split apexes + the Piercing straight shot
      this.projectiles.push(pr);
      // b59.145 Split/Backfire: every shot also flies a twin at 180° behind
      // you — the fan now covers your back (a full copy of the shot).
      if (this.apex('split') === 'backfire') {
        const bt = makeProjectile(fx, fy, base + off + Math.PI, s, false);
        this.armPlayerShot(bt, s, dmgBoost);
        this.projectiles.push(bt);
      }
    }
    for (let i = 0; i < s.seeker; i++) {
      const pr = makeProjectile(fx, fy, base + rand(-0.5, 0.5), s, false);
      pr.seeker = true;
      // b59.117 (player: "make homing shots half damage by default — so not
      // Pareto dominating the other projectile increases"): the base bolt is
      // HALF a shot's damage — homing is now a real trade (reliability for
      // yield), and Split's full-damage fan is a live choice again. The
      // b59.31 Hunter apex restores the bolt to FULL (its "double" is off
      // the half base — the apex identity: "your homing hits as hard as
      // your gun").
      pr.dmg = s.damage * dmgBoost * (this.apex('seeker') === 'hunter' ? 1 : 0.5);
      // b59.146 synergy: the homing bolt ALSO pierces when the Piercing card
      // is built — it inherits the per-creature ledger and the pierce apexes
      // (the whole build is homing piercing missiles).
      if (s.pierce > 0) { pr.pierceLedger = true; pr.hitN = new Map(); }
      this.projectiles.push(pr);
    }
    this.shotN++; // b59.50: ONE shot, however many bolts it threw
    // b59.31 Long Shot/Long Fuse apex: every shot lives 35% longer.
    if (this.apex('range') === 'longfuse') for (let i = from; i < this.projectiles.length; i++) this.projectiles[i].life *= 1.35;
    if (this.projectiles.length > 400) this.projectiles.splice(0, this.projectiles.length - 400);
    if (!firedBeam) this.audio.play('shoot'); // the beam has its own voice (fireBeam)
  }

  // b59.44 Overload: the meter-gated big swing. A line through the whole
  // arena from the firing body — everything on the line takes 3× shot
  // damage (+0.25×/level). Costs 20 drive (−1/level) unless Freeburn
  // carries it while OVERDRIVE. A phased/cloaked Warden is a ghost: a beam
  // is a shot, and shots pass through (the Presence field is the designed
  // exception — a field is not a shot).
  fireBeam(fx, fy, ang, dmg) {
    const p = this.player, s = p.stats, O = CFG.overload;
    const free = this.overdrive && this.apex('overload') === 'freeburn';
    const mul = O.dmgMul + (s.overload - 1) * O.dmgStep;
    const dx = Math.cos(ang), dy = Math.sin(ang);
    const x2 = fx + dx * O.len, y2 = fy + dy * O.len;
    let hits = 0;
    for (const e of this.enemies) {
      if (e.dead) continue;
      if (e.kind === 'warden' && e.state === 'cloak') continue; // a ghost: shots pass through
      const rx = e.x - fx, ry = e.y - fy;
      const along = rx * dx + ry * dy;
      if (along < -e.radius || along > O.len + e.radius) continue;
      if (Math.abs(rx * dy - ry * dx) <= O.halfW + e.radius) {
        this.damageEnemy(e, dmg * mul);
        // b59.44 Latch: the beam pins the creatures it cross (the Warden
        // keeps moving — a stunned boss is a dead fight).
        if (this.apex('overload') === 'latch' && !e.boss) e.stunT = Math.max(e.stunT || 0, O.stun);
        hits++;
      }
    }
    if (!free) this.gainGlow(-(O.cost - (s.overload - 1) * O.costStep)); // gainGlow clamps at 0
    // b59.44 Afterlight: the beam's light lingers — the line keeps burning
    // (3.5s, 6 dps to anything that crosses it). The cut outlives the beat:
    // at 3.5s vs the ~3.75s gong gap, the previous cut is still glowing when
    // the next one lands (FE: one live cut per beat is the arena's read).
    if (this.apex('overload') === 'afterlight') {
      this.burnLines.push({ x1: fx, y1: fy, x2, y2, t: O.alDur });
      if (this.burnLines.length > 12) this.burnLines.shift(); // one cut per gong; high fire rates get the kill-box cross
    }
    this.beams.push({ x1: fx, y1: fy, x2, y2, t: O.life });
    this.flash(0.08, '#fff3c4');
    this.addShake(hits ? 5 : 2);
    this.audio.play('flare');
  }

  // b59.179 (device: "it despawns if it bumps into the warden, it should
  // only be a hazard for the player"): the three-shot stop is GONE. On a
  // Split-fan build the player's own bullets — all converging on the
  // Warden, which the fork crosses right next to — were spending 3 shots
  // and the fork clattered out mid-crossing, reading as "it hit the
  // warden". The fork is a pure player-side hazard now: shots pass
  // through it, it ALWAYS completes the rim-to-rim crossing, and the
  // counter is the dash's i-frames (the bite respects p.dashActive).
  projectileCollide(p) {
    const pl = this.player;
    for (const e of this.enemies) {
      if (e.dead) continue;
      // R59.1: the hit ledger — a shot can't strike the same enemy twice.
      // b59.146 Piercing/Double Tap: the pierce ledger runs to TWO strikes
      // on the same body (two hits on the pass).
      const strikes = p.pierceLedger ? (p.hitN.get(e) || 0) : (p.hit.has(e) ? 1 : 0);
      const cap = (p.pierceLedger && this.apex('pierce') === 'doubletap') ? 2 : 1;
      if (strikes >= cap) continue;
      if (e.kind === 'warden' && e.state === 'cloak') continue; // the cloaked Deep One is untargetable — a shot passes through
      const rr = p.radius + e.radius;
      const dx = e.x - p.x, dy = e.y - p.y;
      if (dx * dx + dy * dy <= rr * rr) {
        // Long Shot (b57, skill): distance is damage — the farther this shot
        // has flown when it lands, the harder it hits. Point-blank is flat;
        // 300px out is +100% per level. Kiting is a damage source.
        let hit = p.dmg * (p.crit ? pl.stats.critDmg : 1);
        // b59.31: Long Shot per-level — +100% at 300px for L1, +75% per level
        // after; Sniper (Long Shot apex) adds +300%. Kiting compounds.
        if (pl.stats.range)
          hit *= 1 + Math.min(1, p.travel / CFG.range.px) * (1 + 0.75 * (pl.stats.range - 1) + (this.apex('range') === 'sniper' ? 2 : 0));
        // b59.44 Presence/Conduct apex: a shot that lands on a creature in
        // your range feeds the meter — staying close pays in drive, not
        // just damage. (Range includes the Halo extension.)
        if (pl.stats.presence > 0 && this.apex('presence') === 'conduct') {
          const pr = CFG.presence.radius + (this.apexChosen.presence === 'halo' ? CFG.presence.halo - CFG.presence.radius : 0);
          const inR = dist2(pl.x, pl.y, e.x, e.y) <= (pr + e.radius) ** 2
            || (pl.echo && pl.echo.alive && dist2(pl.echo.x, pl.echo.y, e.x, e.y) <= (pr + e.radius) ** 2);
          if (inR) this.gainGlow(1);
        }
        // b59.146 Double Tap: the strike lands `cap` times — a piercing shot
        // crosses a body and strikes it twice (the ledger marks it at cap).
        // A plain shot is cap 1, so this is a no-op for the non-piercing gun.
        for (let h = 0; h < cap; h++) this.damageEnemy(e, hit, true, p.crit);
        // b59.145 Friend/Marksman: the friend's shot brands the target —
        // +20% from you for 3s (the mark is read centrally in damageEnemy).
        if (p.fromFriend && this.apex('friend') === 'marksman') e.mmT = 3;
        // b59.145 Friend/Shell Fire: the friend's shot is a SHELL — it
        // bursts on impact (1× its damage in a 60px radius) and is spent.
        if (p.fromFriend && this.apex('friend') === 'shellfire') {
          for (const o of this.enemies) {
            if (o.dead || o === e) continue;
            if (dist2(p.x, p.y, o.x, o.y) <= (60 + o.radius) ** 2) this.damageEnemy(o, p.dmg, false);
          }
          p.dead = true;
          break;
        }
        // (Critical Flash/Lucky Shot retired b59.153 with the card's move
        // to the passive tier — the crit→dash chain is gone with it.)
        // (Heavy Shot/Quake retired b59.152 with the card's move to the
        // passive tier — the push lane is Repulsor Rounds' alone.)
        // Scorch (b57): your shots brand the hit — the burn runs 2s, refreshed
        // on every new hit. Bosses don't burn (the Warden's a different fight).
        // (b59.156: Smoulder's 2× duration is retired with the slot → Firewall.)
        // b59.31 Fever/Pyre apex: while OVERDRIVE the shots brand the hit
        // even without the Scorch card (its own tick flag, QA).
        if (!e.boss && (pl.stats.scorch || (this.overdrive && this.apex('fever') === 'pyre'))) {
          e.burnT = Math.max(e.burnT || 0, CFG.scorch.dur);
          if (this.apex('fever') === 'pyre' && !pl.stats.scorch) e.pyreBrand = true;
        }
        // b59.31 Repulsor Rounds: a landed shot PUSHES the creature back.
        // Apexes: Bulldoze ×2 on husks; Riot ×3 inside the 0.5s post-kill
        // window; Skitter — a push at the arena rim slams the creature into
        // the wall for splash damage on the packed.
        if (pl.stats.knockback > 0 && !e.boss) {
          let kb = pl.stats.knockback;
          if (this.apexChosen.repulse === 'bulldoze' && e.kind === 'husk') kb *= 2;
          if (this.apexChosen.repulse === 'riot' && pl.riotT > 0) kb *= 3;
          // b59.42 (player: "kill the creatures current momentum before
          // applying the push"): the push was additive while the creature
          // kept walking back, so at low levels it was eaten. Now a landed
          // push FLINCHES the target for a beat — its AI stops running
          // (the stunT gate below the knockback lunge) while the lunge
          // flies out, so the shove lands unopposed. 0.06s reads as a
          // flinch, not a lock.
          e.stunT = Math.max(e.stunT || 0, 0.06);
          const d = Math.hypot(dx, dy) || 1;
          e.kbx += (dx / d) * kb; e.kby += (dy / d) * kb;
          if (this.apexChosen.repulse === 'skitter' && this.arena) {
            const ax = e.x - this.arena.x, ay = e.y - this.arena.y;
            if (ax * ax + ay * ay > (this.arena.r - e.radius - 12) ** 2)
              for (const o of this.enemies) {
                if (o.dead || o === e) continue;
                if (dist2(e.x, e.y, o.x, o.y) <= (60 + o.radius) ** 2) this.damageEnemy(o, 12, false);
              }
          }
        }
        // b59.31 Executioner/Stun apex: a crit pins the target for a beat.
        // b59.162 (player: "it should stun the warden"): the stun now
        // REACHES the Warden — with the boss's own passive: it can only be
        // stunned once every 5s (CFG.warden.stunImmunity). e.stunCdT ticks
        // in updateEnemy (entities.js) and is set only when a stun lands.
        if (p.crit && this.apexChosen.executioner === 'stun' && (!e.boss || (e.stunCdT || 0) <= 0)) {
          e.stunT = 0.3;
          if (e.boss) e.stunCdT = CFG.warden.stunImmunity;
        }
        p.hit.add(e);
        if (p.pierceLedger) {
          // b59.146 Piercing/Deep Cut: the line deepens — each creature the
          // shot passes through extends its travel (travel-only now; the
          // homing-reach clause moved out with the base homing).
          if (this.apex('pierce') === 'deepcut') {
            p.extN = Math.min(5, (p.extN || 0) + 1);
            p.life += CFG.weapon.projLife * 0.1;
          }
          // b59.146 Double Tap: the body is marked at its FULL share (cap)
          // in one pass — the ledger and the homing skip treat it as spent.
          p.hitN.set(e, cap);
          // b59.145 Piercing/Lance Barrage: three creatures in a line — the
          // line detonates where it completes (2× the shot, 120px radius).
          if (this.apex('pierce') === 'lance' && p.hitN.size >= 3 && !p.lanceFired) {
            p.lanceFired = true;
            // 2× the shot damage (the card's promise) in a 120px radius.
            for (const o of this.enemies) {
              if (o.dead || o === e) continue;
              if (dist2(p.x, p.y, o.x, o.y) <= (120 + o.radius) ** 2) this.damageEnemy(o, p.dmg * 2, false);
            }
            p.dead = true;
            break;
          }
        }
        // Chain Arc (b57): the hit arcs onward to the nearest untouched
        // creature. (Hops = card level: L1 arcs once, L2 arcs twice.)
        // b59.31: max 10 — the arc hops a second time at L4 and a third at L7.
        // b59.31 Chain Arc/Storm apex: one more hop.
        if (pl.stats.arc) this.chainArc(p, e, pl, 1 + Math.floor((pl.stats.arc - 1) / 3) + (this.apex('arc') === 'storm' ? 1 : 0));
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
      // b59.32: the ring's impact point (on the circle, toward you) chooses the body.
      const a = angleTo(sw.x, sw.y, pl.x, pl.y);
      this.threatHit(sw.x + Math.cos(a) * sw.r, sw.y + Math.sin(a) * sw.r, CFG.warden.shockwave.dmg * this.depthScale.dmg * (sw.dmgMul || 1), null, true, 'shockwave'); // Warden-originated: base dmg × the Warden's own depthScale multiplier × the enrage multiplier (b59.116: the ring bites harder once the fight drags)
    }
    // b59.156: the friend is crossed by the ring on his OWN terms (his radius,
    // his own one-shot) — independent of whether the ring also reached you.
    const swk = pl.kin;
    if (swk && swk.alive && !sw.kinHit &&
        Math.abs(dist(swk.x, swk.y, sw.x, sw.y) - sw.r) < swk.radius + 14) {
      sw.kinHit = true;
      this.damageKin(CFG.warden.shockwave.dmg * this.depthScale.dmg * (sw.dmgMul || 1), null);
    }
    if (sw.r > sw.max) this.shockwave = null;
  }

  // b59.27 (FE act): THE FOUNDRY SLAMS — the crack is the VERB. A jagged
  // one-off tear in the b59.22 floor at the locked stomp point: it stays
  // `life` seconds (the pressure — the fight routes around it), burns on
  // the STANDARD enemy-contact pass (a floor that bites like a body),
  // then cools `cool` and seals — the foundry re-pours its own floor.
  // The shockwave ring that delivers it is the shock verb's, untouched.
  crackJag(t0, t1) {
    // One-off geometry (the FE ticket's build note): unique jag per crack,
    // never a shared tile — repeated stomps compose as a starburst of
    // damage, never a pattern. Points are {t, o}: distance along the line,
    // perpendicular offset — the zig stays inside the band.
    // b59.179: ranged — the stomp's L legs run 0..2L from the corner; the
    // defaults are the old full line (−L..L) for any other caller.
    const L = this.spawnRadius;
    const a = t0 ?? -L, b = t1 ?? L;
    const pts = [];
    let o = 0;
    for (let t = a; t < b; t += 30 + Math.random() * 50) {
      o = clamp(o + (Math.random() - 0.5) * 14, -13, 13);
      pts.push({ t, o });
    }
    pts.push({ t: b, o });
    return pts;
  }

  addCrack(x, y, ang, jag, killed = false, opts = {}) {
    if (!this.cracks) this.cracks = [];
    const s = CFG.warden.acts.stomp;
    // b59.28 (FE act): the crack system is the campaign's floor-tear
    // mechanic — the foundry's PLATES (8s, wide band) and ember's molten
    // SEAMS (shorter life, its own numbers) both wear it. opts override the
    // stomp defaults; the maxLive cap and the hiss clock are shared.
    const life = opts.life ?? s.life;
    const cool = opts.cool ?? s.cool;
    const band = opts.band ?? s.band;
    // b59.78: the saws ride the VISIBLE rail only — render.js clips the
    // drawn tear at arena.r − 10, and the rail is that same circle (a
    // saw that turns past the drawn end rides floor the room never shows,
    // the b59.112 device bug). b59.179: the rail is the L — leg A (ang)
    // then leg B (ang2), both measured from the corner at (x, y), the
    // stomp point. u ∈ [0, sawT1] runs corner → end A → back through the
    // corner → end B (the corner is crossed, not turned at — the tear is
    // one continuous rail); the saws ping-pong on u and count trips.
    let sawLenA = jag[jag.length - 1].t, sawT1 = 2 * jag[jag.length - 1].t;
    let sawsOk = true;
    if (opts.saws && this.arena && opts.ang2 !== undefined) {
      const rEff = this.arena.r - 10; // the drawn tear's end (drawCrack's clip)
      const clipRay = (a) => {
        // the ray from the corner (inside the room) out along angle a:
        // where it meets the clip circle
        const px = x - this.arena.x, py = y - this.arena.y;
        const dx = Math.cos(a), dy = Math.sin(a);
        const bq = 2 * (px * dx + py * dy);
        const cq = px * px + py * py - rEff * rEff;
        if (cq > 0) return 0; // a corner outside the room: no rail that way
        const disc = bq * bq - 4 * cq;
        return disc > 0 ? (-bq + Math.sqrt(disc)) / 2 : 0;
      };
      sawLenA = clipRay(ang);
      sawT1 = sawLenA + clipRay(opts.ang2);
      if (sawT1 < 60) sawsOk = false; // a wall-kiss corner: no rail for the teeth
    }
    // Never a grid: at most maxLive HOT cracks at once. A third stomp
    // seals the oldest early — it jumps straight into its cool and seals.
    // (weight × life math should make this rare; the cap makes it impossible.)
    if (!killed) {
      const hot = this.cracks.filter((c) => c.age < c.life);
      if (hot.length >= s.maxLive) {
        hot.sort((a, b) => b.age - a.age);
        const old = hot[0];
        old.age = old.life;
        old.sealed = true; // b59.179: the floor was RE-POURED — the saws die with the rail (the natural cool does not: the ride runs its own clock)
        // b59.27 (QA N1): the foundry re-pours the floor NOW — the sealed
        // crack's decay clock stops with the seal, not at its original end
        if (old.hissStop) { old.hissStop(); old.hissStopped = true; }
      }
    }
    const crack = {
      x, y, ang, jag,
      ang2: opts.ang2, jag2: opts.jag2, // b59.179: the L's second leg (undefined = a single-line crack, the ember seam)
      age: 0,
      life: killed ? 0 : life, // a mid-lift kill: the mass still lands, but no author is left to keep it hot — it seals during the cool (free spectacle, no free hazard)
      cool: cool,
      band: band,
      // b59.28: the burn runs the JAG'S length (the seam is shorter than
      // spawnRadius — the damage must end where the tear is drawn)
      len: jag[jag.length - 1].t,
      // b59.27 (QA N2): the standard enemy-contact number — the same as
      // touching a mote. A live mote rides depthScale.dmg at contact, so
      // the floor does too: a depth-5 floor bites like a depth-5 body
      dmg: CFG.creatures.mote.dmg,
      contactCd: 0,
      hissStopped: false,
      burn: opts.burn !== false, // b59.78: the stomp's crack is spectacle + rail only (burn: false); the ember seam (default) keeps the burn
      saws: opts.saws && sawsOk ? [] : null, // b59.78: THE FOUNDRY PLACES them — the stomp's teeth, riding the visible rail (b59.112: a tear that can't show them hosts none)
      sawDmg: opts.saws && sawsOk ? opts.saws.dmg : 0, // 0.8× the boss's contact, snapshotted at placement
      sawLenA, sawT1, // b59.179: the L rail in u-space (corner → end A is [0, sawLenA]; the whole ride is [0, sawT1])
      sawClock: 0,
      sawsPlaced: 0,
      sealed: false,
    };
    // the hiss is the decay clock — a killed Warden's crack hisses only
    // its short cool; QA N1: the voice is stoppable (early seal, descent)
    crack.hissStop = this.audio.startCrackHiss(killed ? cool : life);
    this.cracks.push(crack);
  }

  // b59.28 (FE act): THE GLACIER RINGS — the frost patches are a SLOW
  // field, not a bite (the room remembers, it does not damage). The
  // strongest patch wins (no multiplicative stacking); the player's own
  // dash is never chilled — the counter costs the dash you already pay.
  chillFactor(pl) {
    if (!this.chillZones || !this.chillZones.length) return 1;
    let f = 1;
    for (const z of this.chillZones) {
      const dx = pl.x - z.x, dy = pl.y - z.y;
      if (dx * dx + dy * dy < z.r * z.r) f = Math.min(f, CFG.warden.acts.frost.slowMul);
    }
    return f;
  }
  updateChillZones(dt) {
    if (!this.chillZones || !this.chillZones.length) return;
    for (const z of this.chillZones) z.age += dt;
    this.chillZones = this.chillZones.filter((z) => z.age < z.life);
  }

  updateCracks(dt) {
    if (!this.cracks || !this.cracks.length) return;
    const pl = this.player;
    for (const c of this.cracks) {
      c.age += dt;
      if (c.contactCd > 0) c.contactCd -= dt;
      // b59.27 (QA N1): the hiss IS the decay clock — it stops when the
      // clock runs out (life; a killed Warden's crack: its short cool).
      // An early seal stops it earlier (addCrack's cap block).
      const clock = c.life === 0 ? c.cool : c.life;
      if (!c.hissStopped && c.age >= clock) { c.hissStopped = true; if (c.hissStop) c.hissStop(); }
      // b59.78: THE FOUNDRY PLACES — while the crack is hot, a saw pops
      // out of the Warden's own landing point (the crack's corner) every
      // interval — the stagger IS the placing. b59.179: each saw then
      // rides the L rail for trips (6 = three full up-and-downs) on its
      // OWN clock and despawns — the ride outlives the crack's heat (the
      // dim rail lingers while the teeth run; the Warden attacks on — it
      // was never locked, stompLand → chase). An early seal (the maxLive
      // cap re-pours the floor) still kills the teeth: the rail is gone.
      if (c.saws) {
        const sw = CFG.warden.acts.stomp.saws;
        if (c.age < c.life && c.sawsPlaced < sw.count) {
          c.sawClock += dt;
          while (c.sawClock >= sw.interval && c.sawsPlaced < sw.count) {
            c.sawClock -= sw.interval;
            // out of the corner, down leg A (the 0.55s stagger spreads
            // the column along the rail as they ride)
            c.saws.push({ u: 0, dir: 1, trips: 0, x: c.x, y: c.y, dx: Math.cos(c.ang), dy: Math.sin(c.ang) });
            c.sawsPlaced++;
            this.audio.play('sawPlace');
          }
        }
        if (c.sealed) {
          c.saws.length = 0; // the floor was re-poured — the teeth stop with it
        } else {
          const caA = Math.cos(c.ang), saA = Math.sin(c.ang);
          const hasB = c.ang2 !== undefined; // a single-leg crack rides leg A only
          const caB = hasB ? Math.cos(c.ang2) : 0, saB = hasB ? Math.sin(c.ang2) : 0;
          const alive = [];
          for (const s of c.saws) {
            s.u += s.dir * sw.speed * dt;
            if (s.u >= c.sawT1) { s.u = c.sawT1; s.dir = -1; s.trips++; }
            else if (s.u <= 0) { s.u = 0; s.dir = 1; s.trips++; }
            const onB = hasB && s.u > c.sawLenA; // past the corner: leg B
            const uu = onB ? s.u - c.sawLenA : s.u;
            const cao = onB ? caB : caA, sao = onB ? saB : saA;
            s.x = c.x + cao * uu; s.y = c.y + sao * uu;
            s.dx = cao * s.dir; s.dy = sao * s.dir;
            if (s.trips < sw.trips) alive.push(s);
          }
          c.saws = alive;
        }
      }
    }
    // The burn: the standard contact pass — the same number as a mote
    // touch (c.dmg), the same 0.6s cadence, the same i-frames + dash
    // guard as handleContacts. A crossing tax, never a wall. The Warden
    // is immune by construction (the crack only bites the player — the
    // floor answers to the Foundry).
    if (pl.invuln <= 0 && !pl.dashActive) {
      for (const c of this.cracks) {
        if (!c.burn) continue; // b59.78: the stomp's crack is inert — the saws are the teeth now (ember's seam keeps the burn)
        if (c.age >= c.life || c.contactCd > 0) continue; // cooling: the hiss has stopped
        const dx = pl.x - c.x, dy = pl.y - c.y;
        const ca = Math.cos(c.ang), sa = Math.sin(c.ang);
        if (Math.abs(dx * ca + dy * sa) > (c.len ?? this.spawnRadius)) continue; // beyond the tear (b59.28: the seam's burn ends where the seam is drawn)
        const perp = Math.abs(-dx * sa + dy * ca);
        { // b59.156: the burning seam reaches the friend on his own radius (his i-frames are the cadence)
          const half = c.len ?? this.spawnRadius;
          this.kinSeg(c.x - ca * half, c.y - sa * half, c.x + ca * half, c.y + sa * half, c.band / 2, c.dmg * this.depthScale.dmg, null);
        }
        if (perp < pl.radius + c.band / 2) {
          c.contactCd = 0.6;
          // b59.27 (QA N2): the floor bites like a body — the number rides
          // the depth scale the same way a live mote contact does.
          // b59.32: the point of the tear under you chooses the body.
          const half = c.len ?? this.spawnRadius;
          const t = clamp(dx * ca + dy * sa, -half, half);
          this.threatHit(c.x + t * ca, c.y + t * sa, c.dmg * this.depthScale.dmg, null, false, 'crack');
          break; // one tick per frame, same as the contact pass
        }
      }
      // b59.78: the PLACED SAWS — 0.8× the boss's contact number
      // (snapshotted at placement), the i-frame + dash grammar of every
      // other hit; the hit buys 0.6s of invuln, which IS the cadence.
      // The Warden is immune by construction, like the line.
      {
        const sr = CFG.warden.acts.stomp.saws;
        outer: for (const c of this.cracks) {
          if (!c.saws) continue;
          for (const s of c.saws) {
            const wx = s.x, wy = s.y; // b59.179: the sim's own path point (the L rail), 1:1 with the draw
            const rr = sr.r + pl.radius;
            const ddx = wx - pl.x, ddy = wy - pl.y;
            if (ddx * ddx + ddy * ddy < rr * rr) {
              this.threatHit(wx, wy, c.sawDmg, null, false, 'crack'); // "the crack in the floor" — the saw is the crack's
              break outer; // one bite per frame
            }
            this.kinDisc(wx, wy, sr.r, c.sawDmg, null); // b59.156: the saw's teeth reach the friend on his own radius
          }
        }
      }
    }
    // b59.179: a crack with teeth still riding its L lingers past its
    // cool (the dim rail stays under the moving saws until the ride ends).
    this.cracks = this.cracks.filter((c) => c.age < c.life + c.cool || (c.saws && c.saws.length));
  }

  // Delayed Fuse (b57 player idea): the dash's bomb burns its fuse in sim
  // time, then the floor where you WERE goes live. The blast is your damage
  // (OVERDRIVE +20% and Finisher ride along), kills credit normally, and the
  // knockback scatters the swarm off your old position.
  updateBombs(dt) {
    if (this.bombBlast) {
      this.bombBlast.t += dt;
      if (this.bombBlast.t > 0.4) this.bombBlast = null;
    }
    if (!this.bombs.length) return;
    const D = CFG.dashBomb;
    for (let i = this.bombs.length - 1; i >= 0; i--) {
      const b = this.bombs[i];
      b.fuse -= dt;
      // Blink phase accumulates in sim time; the rate ramps up as the fuse
      // runs out, so the charge visibly winds itself.
      b.phase += dt * (5 + 15 * (1 - Math.max(0, b.fuse) / D.fuse));
      if (b.fuse > 0) continue;
      this.bombs.splice(i, 1);
      this.detonateBomb(b);
    }
  }

  detonateBomb(b) {
    this.audio.play('bomb');
    this.addShake(7);
    this.bombBlast = { x: b.x, y: b.y, max: b.radius, t: 0 };
    // b59.159: the blast eats its own trail at the epicentre — the band
    // head (born on the bomb's spot) is consumed along the path out to
    // the blast radius, so no ember orb lingers where the bomb was. A
    // stub shorter than a readable cap is gone entirely. (The DoT pass
    // recomputes the length each frame, so the burned segment stops
    // burning too.)
    if (b.band) {
      const bd = b.band;
      const dx = bd.x2 - bd.x1, dy = bd.y2 - bd.y1;
      const L = Math.hypot(dx, dy);
      if (L > 24) {
        const eat = Math.min(b.radius, L - 24);
        bd.x1 += (dx / L) * eat; bd.y1 += (dy / L) * eat;
      }
      if (Math.hypot(bd.x2 - bd.x1, bd.y2 - bd.y1) < 24) {
        const i = this.dashEmbers.indexOf(bd);
        if (i >= 0) this.dashEmbers.splice(i, 1);
      }
    }
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU;
      spawnParticle(this, b.x, b.y, '#ffb648', 3, b.radius / 0.35, 0.4, a, 0.05);
    }
    for (const e of this.enemies) {
      if (e.dead) continue;
      const d = dist(b.x, b.y, e.x, e.y);
      if (d < b.radius + e.radius) {
        const nx = (e.x - b.x) / (d || 1), ny = (e.y - b.y) / (d || 1);
        e.kbx += nx * b.kb; e.kby += ny * b.kb;
        this.damageEnemy(e, b.dmg);
      }
    }
  }

  // Chain Arc (b57): a landed shot leaps to the nearest creature this shot
  // hasn't touched yet, striking it for a fraction of the shot's own damage
  // (beam, oversize, streak — everything that made the shot strong — rides
  // along). Level 2: a bigger fraction, and the arc hops a second time.
  chainArc(p, src, pl, hops) {
    if (hops <= 0) return;
    const A = CFG.arc;
    // b59.31 Chain Arc/Wide Arc apex: the leap reaches 280px instead of 160.
    const arcR = this.apex('arc') === 'widearc' ? 280 : A.range;
    let best = null, bestD = arcR * arcR;
    for (const e of this.enemies) {
      if (e.dead || e === src || p.hit.has(e)) continue;
      if (e.kind === 'warden' && e.state === 'cloak') continue; // the cloaked Deep One is a ghost
      const dx = e.x - src.x, dy = e.y - src.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD) { bestD = d2; best = e; }
    }
    if (!best) return;
    // b59.31: max 10 — the hop damage grows 50% → 90% across the levels;
    // the Chain Lightning apex adds a flat +40% to every hop.
    const dmg = p.dmg * (p.crit ? pl.stats.critDmg : 1) * (A.mul + 0.05 * (pl.stats.arc - 1) + (this.apex('arc') === 'chainlightning' ? 0.4 : 0));
    if (this.arcs.length < 40)
      this.arcs.push({ x1: src.x, y1: src.y, x2: best.x, y2: best.y, t: 0.16 });
    p.hit.add(best);
    this.audio.play('arc');
    this.damageEnemy(best, dmg);
    this.chainArc(p, best, pl, hops - 1);
  }

  handleContacts() {
    const pl = this.player;
    // b59.127 Deep Slam: while dashing, the bodies' i-frames are a 50/50
    // exchange — contact LANDS on the dashing body (damageBody splits it).
    const slam = !!pl.stats.deepSlam;
    if (pl.dashActive && !slam) return; // a dash phases BOTH bodies (it moves them together)
    for (const e of this.enemies) {
      if (e.dead || e.contactCd > 0) continue;
      // b59.156 Scorch/Firewall: a lit enemy is claimed ground — it cannot
      // hurt any of your bodies on contact while the burn runs.
      if (this.apex('scorch') === 'firewall' && e.burnT > 0) continue;
      const rr = e.radius + pl.radius;
      // b59.32 Simulacrum: each body has its OWN contact and its OWN
      // i-frames — a swarm closing on the echo only wounds the echo.
      // b59.127: mid-dash under Deep Slam the invuln gate lifts — the
      // exchange IS the i-frame.
      if (pl.invuln <= 0 || (pl.dashActive && slam)) {
        const dx = e.x - pl.x, dy = e.y - pl.y;
        if (dx * dx + dy * dy <= rr * rr) {
          e.contactCd = 0.6;
          this.damagePlayer(e.dmg, e, !!e.boss); // Warden contact keeps its teeth (Hollow Light)
          break; // one hit per frame
        }
      }
      const ec = pl.echo;
      if (ec && ec.alive && (ec.invuln <= 0 || (pl.dashActive && slam))) {
        const dx = e.x - ec.x, dy = e.y - ec.y;
        if (dx * dx + dy * dy <= rr * rr) {
          e.contactCd = 0.6;
          this.damageBody(ec, e.dmg, e, !!e.boss);
          break;
        }
      }
      // b59.134: the friend's own contact (incidental — nothing targets
      // him; a body on him is a body that pays at his 0.5× dial).
      const kk = pl.kin;
      if (kk && kk.alive && kk.invuln <= 0 && !pl.dashActive) {
        const rrk = e.radius + kk.radius;
        const dx = e.x - kk.x, dy = e.y - kk.y;
        if (dx * dx + dy * dy <= rrk * rrk) {
          e.contactCd = 0.6;
          this.damageKin(e.dmg, e);
          break;
        }
      }
    }
  }

  damageEnemy(e, dmg, allowAoe = true, crit = false) {
    if (e.dead) return;
    const S = this.player.stats;
    // b59.157 (player ruling): the "+X%" damage bonuses ADD to one pool —
    // +20% then +75% is ×1.95, not ×1.2 × ×1.75. The "×N" effects (Death
    // Throes 2×, the strike cards' 2×/3×/4×) stay multiplicative and apply
    // AFTER the pool. The pool is the single application point, so fire,
    // dash, nova, flare, thorns and arcs all wear it.
    let bonus = 0;
    // OVERDRIVE (R48, b57 rename): +20% to everything you deal.
    if (this.overdrive) {
      bonus += CFG.glow.overdriveDmgMul - 1;
      // b59.31 apexes that ride the state: Fever/Tempstorm +40% — the
      // state makes the card hit harder. (Beam/Overcharge retired b59.151
      // with the card's move to the passive tier.)
      if (this.apex('fever') === 'tempstorm') bonus += 0.4;
    }
    // b59.31 Kill Momentum: every live stack is +4% damage per card level.
    if (S.momentum > 0 && this.player.momentumN > 0)
      bonus += CFG.momentum.stackDmg * S.momentum * this.player.momentumN;
    // (Heavy Shot/Wall Basher retired b59.152 with the card's move to the
    // passive tier — the +50% husk bonus is gone with the branch.)
    // b59.31 Bloodfurnace: the lower you burn, the hotter you hit — zero at
    // full HP, half-strength at the half line, the full per-level bonus at
    // empty.
    if (S.furnace > 0 && this.player.hp < this.player.maxHp * 0.5)
      bonus += 0.12 * S.furnace * (1 - this.player.hp / this.player.maxHp);
    // b59.44 Presence: +12% per level from you, in range. Applied centrally
    // like every other "damage you deal" bonus: shots, dashes, arcs, novas
    // and thorns all wear it, and it reaches the Warden from level 1 (no
    // card in the deck special-cases the boss — standing next to it is the
    // price: its body bites 26 on the 0.6s contact cadence). The field is
    // read from BOTH bodies: with Simulacrum you are two, and the light
    // stands in two places.
    if (S.presence > 0) {
      const pr = CFG.presence.radius + (this.apex('presence') === 'halo' ? CFG.presence.halo - CFG.presence.radius : 0);
      const rr = (pr + e.radius) ** 2;
      let inR = dist2(this.player.x, this.player.y, e.x, e.y) <= rr;
      const ec = this.player.echo;
      if (!inR && ec && ec.alive) inR = dist2(ec.x, ec.y, e.x, e.y) <= rr;
      if (inR) bonus += CFG.presence.step * S.presence;
    }
    // b59.31 Seismic/Tremor apex: marked creatures take +10% PER STACK
    // (max 3 wave hits) from you.
    if ((e.markT || 0) > 0 && this.apex('seismic') === 'tremor') bonus += 0.1 * (e.tremorN || 1);
    // b59.145 Friend/Marksman: the friend's spotlight — +20% from you for
    // 3s on anything his shot has touched (the mark is set in
    // projectileCollide, the clock in entities.updateEnemy).
    if ((e.mmT || 0) > 0 && this.apex('friend') === 'marksman') bonus += 0.2;
    // b59.31 deep cards that ride every hit:
    // War Drum — while a Warden lives, the drums play (flag set per frame):
    // +50% damage.
    if (this.warDrum) bonus += 0.5;
    // b59.117 (FE act): THE BREAKDOWN — past the enrage mark the Warden
    // takes growing damage (breakPer10 per 10s over, capped at breakCap):
    // the fight that drags is the fight that ENDS. b59.123: the mirror —
    // the SAME number scales the damage the Warden deals (entities.js
    // updateWarden), so this is the player's half of a mutual deathmatch.
    if (e.boss && e.enraged) {
      const over = (e.fightT || 0) - CFG.warden.enrage.at;
      if (over > 0) bonus += Math.min(CFG.warden.enrage.breakCap - 1, CFG.warden.enrage.breakPer10 * (over / 10));
    }
    // Finisher (b57): the killing blow — creatures below half vitality take
    // +50% per level (b59.157: was +75%). Checked BEFORE the hit lands
    // (wounded, not just-killed). b59.31 Hunger apex: the band widens to 75%.
    const finBelow = this.apex('finisher') === 'hunger' ? 0.75 : CFG.finisher.below;
    if (S.finisher && e.hp < e.maxHp * finBelow) bonus += CFG.finisher.mul * S.finisher;
    // b59.31 Executioner/Reaper apex: a CRIT applies the Finisher bonus
    // again — the BONUS, not a compound, so a crit on a wounded target is
    // the pool's biggest single line, not a multiplier squared.
    if (crit && S.finisher && this.apexChosen.executioner === 'reaper' && e.hp < e.maxHp * finBelow)
      bonus += CFG.finisher.mul * S.finisher;
    dmg *= 1 + bonus;
    // The "×N" effects stay multiplicative and apply AFTER the pool
    // (b59.157):
    // Death Throes — below 10% HP, the endgame 2× spike (b59.51: EITHER
    // body on its last fumes lights the spike — the pair is one player).
    if (S.deathThroes && this.bodyLow(0.1)) dmg *= 2;
    // b59.28 (FE act): THE GEODE RAISES THE FACET WARD — while the ward
    // lives, damage taken drops to dmgMul; each hit counts FULL against
    // the ward's own hp, so a focused burst BREAKS it early (the shield
    // is a window to spend your tools on, or kite — never a wall).
    if (e.boss && e.aegisT > 0) {
      e.aegisHp -= dmg;
      if (e.aegisHp <= 0) e.aegisT = 0; // the ward shatters: the aegis state releases the burst
      dmg *= CFG.warden.acts.aegis.dmgMul;
    }
    const hpBefore = e.hp; // b59.156: for Collateral's overkill + Dash on the Kill's finish check
    e.hp -= dmg;
    e.hitFlash = 1;
    // (b59.41: the old lifesteal block is GONE — Sap now heals off the
    // light you collect, not the damage you deal. See moteHealValue().)
    // Warden weight: a beat (brief freeze + shake) each time it weakens past
    // 75/50/25%. b59.117 (device: "the screen flash + sound on phase change
    // feels like being damaged"): the beat's screen flash is GONE — a full
    // red tint read as player damage, and red is the hazard/low-HP channel.
    // The weight is the freeze + shake; the read moved to the Warden itself
    // (the phase pulse) and the boss bar (the phase ticks).
    if (e.boss && e.hp > 0) {
      const frac = e.hp / e.maxHp;
      const last = e.phaseFrac !== undefined ? e.phaseFrac : 1;
      for (const th of [0.75, 0.5, 0.25]) {
        if (last > th && frac <= th) { this.hitstop = Math.max(this.hitstop, 0.06); this.addShake(9); break; }
      }
      e.phaseFrac = frac;
      // R59.19: the PHASE SHIFT — crossing one of THIS Warden's band
      // thresholds (e.phaseThs from spawn) drops it into a hotter phase:
      // the verb tempo tightens, its stats step up off the BASE (not off a
      // shifted stat), and it takes a breath (restT) — the
      // pressure/release hinge of the fight. (The cosmetic beat above stays
      // on the fixed 75/50/25 marks for every Warden; for a 4-phase Warden
      // the two systems land on the same fractions.)
      if (e.phaseThs) {
        const want = e.phaseThs.filter((th) => frac <= th).length;
        if (want > e.phase) {
          e.phase = want;
          const tiers = CFG.warden.phases.tiers;
          const tier = tiers[Math.min(want, tiers.length - 1)];
          // b59.116: the tier rescale steps off the BASE — and carries the
          // enrage multiplier (e.enrageMul) through, so a phase shift after
          // the mark can't wash the Warden's damage. b59.123: enrageMul is
          // now the MOVING mirror value (the breakdown curve), so the
          // rescale carries whatever the ramp has climbed to.
          e.dmg = e.baseDmg * tier.dmg * (e.enrageMul || 1);
          e.speed = e.baseSpeed * tier.speed;
          e.restT = tier.rest; // FE b59.19: tapered per tier (0.9 / 0.75 / 0.6)
          this.hitstop = Math.max(this.hitstop, 0.1);
          this.addShake(12);
          // b59.117 (device: "the screen flash + sound on phase change feels
          // like being damaged — another way to show the phase increase?"):
          // the screen flash and the glitch voice are GONE. The shift reads
          // two other ways, both off the hazard channel: (1) the Warden's
          // own body flares WHITE-HOT for a beat (e.phasePulse — the
          // phase-heat language, local to the body, works on every
          // background, never collides with the red attack tells), and
          // (2) the boss bar's phase tick lights (the standing state: which
          // phase you're in, at a glance, no re-learning per fight).
          e.phasePulse = 1;
          e.phasePulseDelay = 0.2; // FE b59.117: crest AFTER the hit-flash
        }
      }
    }
    if (e.hp <= 0) {
      this.killEnemy(e, allowAoe); // runs first: e.dead is set, so the bounces below can't ping-pong back to it
      // b59.156 Finisher/Collateral: overkill is your damage that went past
      // zero — it transfers to the nearest creature within 200px, and can
      // chain (each bounce's own overkill is smaller, so it converges).
      if (this.apex('finisher') === 'collateral') {
        const overkill = -e.hp;
        if (overkill > 0) {
          let target = null, best = 200 * 200;
          for (const o of this.enemies) {
            if (o.dead || o === e) continue;
            const dx = o.x - e.x, dy = o.y - e.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < best) { best = d2; target = o; }
          }
          if (target) this.damageEnemy(target, overkill, false);
        }
      }
      // b59.156 Finisher/Dash on the Kill: finishing a creature that was
      // already below half vitality readies your dash.
      if (this.apex('finisher') === 'dashkill' && e.maxHp > 0 && hpBefore / e.maxHp < 0.5)
        this.player.dashCd = 0;
    }
  }

  killEnemy(e, allowAoe = true) {
    if (e.dead) return;
    e.dead = true;
    // b59.162 (device: "Stop shockwave on warden kill"): the expanding ring
    // is a game-level field — it outlived its caster and kept biting after
    // the kill. The ring dies with the Warden.
    // b59.168 (device: "Some warden attacks still continue after it has
    // died"): the boss's MOVES end with the boss. clearField (the boss
    // block below) dissolves the field, but two live threats outlived the
    // body:
    if (e.boss) {
      this.shockwave = null;
      // (1) the boss's OWN teeth — spores, pursuit orbs, shards, bolts —
      // run to their life (up to 6s of hunting after the kill); the teeth
      // leave with the fang. Swarm shots are not boss-flagged and keep
      // flying (they have their own casters).
      this.enemyProjectiles = this.enemyProjectiles.filter((pr) => !pr.boss);
      // (2) hot cracks from EARLIER stomps/seams keep their saws spitting
      // and their burn live; the dying boss's own stomp already seals short
      // (addCrack killed=true) — seal the rest: no author is left to keep
      // the floor hot (free spectacle, no free hazard).
      // b59.179: the seal KILLS THE TEETH too — the ride clock outlives
      // the heat (b59.179's lingering rail), so a dead boss would otherwise
      // keep its saws running on the dim rail (b59.168's bug, one ride over).
      if (this.cracks) for (const c of this.cracks) {
        c.age = Math.max(c.age, c.life, c.cool || 0);
        c.sealed = true;
        if (c.saws) c.saws.length = 0;
      }
    }
    this.kills++;
    this.streak++;
    this.streakT = 0;
    // The deep feeds your light. (b59.100: Gilded Feast — the old
    // while-OVERDRIVE kill refund — is retired with its card.)
    // The Warden keeps its +80 dump: the built-in anti-snowball.
    const S = this.player.stats;
    // Hard Light: kills feed +2 instead of +8 (the pool is a bank, not a clock).
    const killBase = S.hardlight ? CFG.deep.hardlightKillGlow : CFG.glow.gainKill;
    let killGlow = e.boss ? CFG.glow.gainWarden : killBase;
    // b59.31 Glow Capacitor: the kill's glow wears the card multiplier; the
    // Supercharge apex doubles it while OVERDRIVE. The Warden's +80 dump is
    // untouched (the built-in anti-snowball).
    if (!e.boss) {
      let g = killGlow * S.glowMult;
      if (this.apexChosen.capacitor === 'supercharge' && this.overdrive) g *= 2;
      killGlow = g;
    }
    this.gainGlow(killGlow);
    // (b59.156: the old Clean Kill/mercy drive refund is retired with the
    // apex — its slot is now Dash on the Kill, handled in damageEnemy.)
    // b59.31 Deadfall (deep): every kill DETONATES — 2× shot in 80px.
    // Chain kills cascade into board-clearing novas; the Warden's own death
    // is the biggest one (the deep speaks right after it).
    if (S.deadfall) {
      const D = CFG.deep.deadfall;
      for (const o of this.enemies) {
        if (o.dead || o === e) continue;
        const rr = D.radius + o.radius;
        const dx = o.x - e.x, dy = o.y - e.y;
        if (dx * dx + dy * dy <= rr * rr) {
          this.damageEnemy(o, this.player.stats.damage * D.dmgMul);
          const d = Math.hypot(dx, dy) || 1;
          o.kbx += (dx / d) * D.knockback;
          o.kby += (dy / d) * D.knockback;
        }
      }
    }
    this.dropMotes(e);
    // b59.31 kill-side hooks: Momentum stacks (+ its apex windows at max),
    // Repulsor/Riot, Deadfall's detonation. (b59.44: Mending/Feast's
    // per-kill heal left with the card — Burrow mends off the stillness.)
    if (!e.boss) {
      const p = this.player;
      if (S.momentum > 0) {
        const wasMax = p.momentumN >= CFG.momentum.maxStacks;
        p.momentumN = Math.min(CFG.momentum.maxStacks, p.momentumN + 1);
        p.momentumT = CFG.momentum.decay; // each stack expires after the last kill
        if (!wasMax && p.momentumN >= CFG.momentum.maxStacks) {
          if (this.apexChosen.momentum === 'frenzy') p.frenzyT = 3;
          if (this.apexChosen.momentum === 'berserk') p.berserkT = 3;
        }
      }
      // b59.31 Bloodfurnace/Gambit apex: while the furnace is lit, kills heal 4.
      if (this.apex('furnace') === 'gambit' && p.hp < p.maxHp * 0.5) p.hp = Math.min(p.maxHp, p.hp + 4);
      if (this.apexChosen.repulse === 'riot') p.riotT = 0.5;
    }
    burst(this, e.x, e.y, e.color, CFG.fx.killBurst, 220, 0.6);
    // b59.28 (FE act): THE DISH FISSIONS — a phage-SUMMONED cell that dies
    // splits into two daughters (hpMul of the line, ONE generation — the
    // daughters never fission, so the colony is a pressure beat, not a
    // snowball). Same size as the parent (the R59.21 floor is non-
    // negotiable): the split is in the count, not the silhouette.
    if (!e.boss && e.kind === 'mote' && e.fission) {
      const f = CFG.warden.acts.fission;
      for (let i = 0; i < f.n; i++) {
        if (this.enemies.length >= CFG.spawn.maxConcurrent) break; // the cap is the cap
        const d = makeEnemy('mote', e.x + rand(-14, 14), e.y + rand(-14, 14), swarmScale(this.depth)); // b59.165
        d.hp = d.hp * f.hpMul; d.maxHp = d.maxHp * f.hpMul;
        d.kbx = rand(-70, 70); d.kby = rand(-70, 70);
        this.enemies.push(d);
      }
    }
    // b59.136 (player, device: "Don't like gravity well mutation, remove"):
    // the corpse well is gone with the card — nothing opens here anymore.
    // b59.31 Scorch/Spread Flame apex: a creature that dies while burning
    // passes the brand to up to three near neighbours.
    if (!e.boss && this.apex('scorch') === 'spread' && (e.burnT || 0) > 0) {
      let jumped = 0;
      for (const o of this.enemies) {
        if (o.dead || o === e || o.boss || jumped >= 3) continue;
        if (dist2(e.x, e.y, o.x, o.y) <= 140 * 140) { o.burnT = Math.max(o.burnT || 0, CFG.scorch.dur); jumped++; }
      }
    }
    // (b59.44: Slow Time is retired — the kill keeps its base FX hitstop
    // only; the beat now lives in the hit itself.)
    this.hitstop = Math.max(this.hitstop, CFG.fx.hitStop);
    // (b57: First Light is gone entirely with the BRIGHT de-focus — its
    // crossing-flare was a state-focused card; Scorch took its slot.)
    this.addShake(e.boss ? 18 : 2);
    this.audio.play(e.boss ? 'bossdown' : 'kill');

    if (e.boss) {
      // b59.39 (FE "the cave exhales"): the Warden is down and the room
      // releases its held breath — the sigh arrives 0.5s AFTER the boom
      // (the payoff first, the breath after; same-instant the boom buries
      // it on phone speakers), and the music's pressure drops with the
      // same frame (bossDownAt → quiet → setPressure(0)), so the bed has
      // already loosened when the sigh lands.
      this.audio.play('exhale');
      if (e.state === 'stompLift') {
        // b59.27 (FE ticket §10.10): killed in the air — gravity doesn't
        // care. The mass still lands (the biggest shake), but the crack
        // seals immediately: no author is left to keep it hot — or to
        // place its saws. Free spectacle, no free hazard. (b59.78: the
        // delivery ring is gone with the stomp's — nothing fires.)
        // b59.179: the killed seal draws the SAME L it telegraphed.
        this.addCrack(e.stompX, e.stompY, e.stompAng, e.stompJag, true, { ang2: e.stompAng2, jag2: e.stompJag2 });
        this.addShake(24);
        this.audio.play('stompImpact');
      }
      this.hitstop = 0.35; // the kill lands as an event: time holds, then the world bursts
      this.flash(0.25, e.color);
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + 20);
      this.clearField(); // the release: the whole field becomes light, then the arena breathes
      // b59.122 (player: "deep offer should appear on killing depth 5,10,
      // 15 warden"): THE DEEP'S MOMENT is the KILL — the Warden of depth 5
      // / 10 / 15 falling queues the offer (three not-yet-held deep cards).
      // The b59.31 rules carry over: owned cards leave the pool, the offer
      // speaks after the pending level-ups settle (deepFadeT 0.7s breath),
      // and the finale (every world already seen) is the deep's LAST WORD —
      // no offer interrupts the campaign's last exhale. (b59.116's
      // descent trigger is retired: the door-moment landed "before the
      // fight", the player wanted the reward "for" it.)
      if (CFG.deep.offerDepths.includes(this.depth) && !this.deepQueued) {
        const unseenLeft = CFG.themes.active.filter((t) => !this.worldPath.includes(t)).length;
        if (unseenLeft > 0) {
          const unheld = DEEP_CARDS.filter((c) => !this.mutCount[c.id]);
          if (unheld.length > 0) {
            // QA b59.31 BUG 1: the hand-rolled loop called rand() with no
            // args — NaN index, a no-op swap — so the offer was
            // DETERMINISTIC (same three cards every run) and, with 8+ deep
            // cards held, slice(0,3) carried undefined slots into the UI
            // (render crash). util.shuffle is the correct Fisher-Yates.
            shuffle(unheld);
            this.deepOffer = unheld.slice(0, 3);
            this.deepQueued = true;
            this.deepFadeT = 0.7;
          }
        }
      }
      // The FORKED DESCENT (R57 player call): the Warden's death opens up
      // to TWO gates, one each side of the player, each labelled with the
      // world it opens onto — the descent is a choice you make on foot.
      // (R39: a place you walk into; R41: a fixed walk away, not on the
      // corpse, so the descent stays a deliberate step.) Both offered
      // worlds are drawn from the not-yet-visited list; when only one
      // world is left unseen, a single gate opens for it. While the gates
      // stand, the director stands down (frozen clock, no spawns);
      // stepping in calls descendPortal(pt).
      {
        const p0 = this.player;
        const inArena = (x, y) => !this.arena ||
          Math.hypot(x - this.arena.x, y - this.arena.y) <= this.arena.r - 40;
        const unseen = CFG.themes.active.filter((t) => !this.worldPath.includes(t));
        let picks;
        if (unseen.length === 1) picks = [unseen[0]]; // the last unseen world: one gate
        else if (unseen.length >= 2) {
          const pool = unseen.slice();
          picks = [
            pool.splice(Math.floor(rand(0, pool.length)), 1)[0],
            pool.splice(Math.floor(rand(0, pool.length)), 1)[0],
          ];
        // b59.103 (player: "the game should end after defeating all themes,
        // not keep going for ever"): every world seen — the descent ENDS.
        // The old gate (pickTheme forever) is cut; the way OUT opens
        // instead. One gate, facing the player (the single-gate placement
        // below) — the finale is a beat you TAKE, same grammar as every
        // descent: a labelled door you walk into on foot.
        } else picks = ['surface']; // the finale: the last unseen Warden was the last Warden
        // FE fold (R57): the single finale gate (the last unseen world)
        // opens the way the player is already facing — no walk around the
        // room for the campaign's best beat. R41 walls: a gate beyond the
        // rim is unreachable, so a side that falls outside pivots toward
        // the room's center.
        const place = (a) => {
          let x = p0.x + Math.cos(a) * CFG.portal.spawnDist;
          let y = p0.y + Math.sin(a) * CFG.portal.spawnDist;
          if (!inArena(x, y) && this.arena) {
            const cx = this.arena.x - p0.x, cy = this.arena.y - p0.y;
            const cd = Math.hypot(cx, cy) || 1;
            x = p0.x + (cx / cd) * CFG.portal.spawnDist;
            y = p0.y + (cy / cd) * CFG.portal.spawnDist;
          }
          return { x, y };
        };
        let placed;
        if (picks.length === 2) {
          // R59 (device): "the two portals spawn a bit too close together —
          // spawn them roughly in the center of the walled area (but make
          // sure not too close to the current player position)". The old
          // player±260 placement pivoted BOTH gates toward the room center
          // when the player stood near the rim, so they converged. Now the
          // gates flank the ARENA CENTER along one axis — each in the room's
          // middle area, symmetric, and the axis is picked so both gates
          // stay a real walk away from the player.
          const C = this.arena || { x: p0.x, y: p0.y };
          const off = this.arena ? Math.min(CFG.portal.spawnDist, this.arena.r * 0.55) : CFG.portal.spawnDist;
          const minP = Math.max(140, off * 0.85); // not too close to the player
          const toP = Math.atan2(p0.y - C.y, p0.x - C.x);
          const cands = [toP + Math.PI / 2, p0.facing, toP + Math.PI / 2 + 1.1, toP + Math.PI / 2 - 1.1];
          let ax = cands[0];
          for (const c of cands) {
            const dx = Math.cos(c) * off, dy = Math.sin(c) * off;
            if (inArena(C.x + dx, C.y + dy) && inArena(C.x - dx, C.y - dy) &&
              Math.hypot(C.x + dx - p0.x, C.y + dy - p0.y) >= minP &&
              Math.hypot(C.x - dx - p0.x, C.y - dy - p0.y) >= minP) { ax = c; break; }
          }
          const dx = Math.cos(ax) * off, dy = Math.sin(ax) * off;
          placed = [{ x: C.x + dx, y: C.y + dy }, { x: C.x - dx, y: C.y - dy }];
        } else {
          placed = [place(p0.facing)];
        }
        this.portals = picks.map((theme, i) => ({ x: placed[i].x, y: placed[i].y, t: 0, theme }));
        // two gates must never stand inside each other (a rim fallback can
        // rotate one gate onto the other's line) — push them apart on the
        // perpendicular. QA note (R58): the d=0 case (both gates on the
        // same line) relies on Math.atan2(0, 0) === 0 splitting them along
        // the fixed world-vertical axis — proven rim-safe (worst case
        // 148px inside the rim); keep the proof in mind if this formula
        // or `min` ever changes.
        if (this.portals.length === 2) {
          const [a, b] = this.portals;
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          const min = CFG.portal.r * 2 + 60;
          if (d < min) {
            const m = Math.atan2(b.y - a.y, b.x - a.x) + Math.PI / 2;
            const push = (min - d) / 2 + 1;
            a.x -= Math.cos(m) * push; a.y -= Math.sin(m) * push;
            b.x += Math.cos(m) * push; b.y += Math.sin(m) * push;
          }
        }
      }
      // b59.116 (player: "move the deep offerings back to just at 5, 10
      // and 15"): the offer moved OFF the kill-beat (b59.31's every-4th
      // Warden kill) to the descent gates — it queues in descendPortal on
      // the way into depths 5 / 10 / 15. wardensDown still counts (the run
      // record and the auto-save both carry it).
      this.wardensDown++;
      // b59.133 (player: "kill the wardens homing attack projectiles on
      // warden death"): the pursuit hunters are the one verb whose
      // projectiles outlive their cause — the Warden is gone, its
      // hunters are too.
      for (const q of this.enemyProjectiles) if (q.pursuit) q.dead = true;
      this.emit('bossdown', e);
    }

    if (allowAoe && this.player.stats.aoeRadius > 0) {
      const R = this.player.stats.aoeRadius;
      const D = this.player.stats.aoeDmg;
      for (const o of this.enemies) {
        if (o.dead || o === e) continue;
        const dx = o.x - e.x, dy = o.y - e.y;
        if (dx * dx + dy * dy <= R * R) {
          // b59.31 Detonator apexes: Cascade lets a blast's kills detonate on
          // (the usual no-chain-aoe rule lifts); Shock Ring scatters the ring.
          this.damageEnemy(o, D, this.apex('aoe') === 'cascade');
          if (this.apex('aoe') === 'shockring' && !o.boss) {
            const dd = Math.hypot(dx, dy) || 1;
            o.kbx += (dx / dd) * 240; o.kby += (dy / dd) * 240;
          }
        }
      }
      burst(this, e.x, e.y, '#ffffff', 8, 320, 0.3);
      // b59.155 (player: "a subtle radius tell on the Detonator's kill-blast"):
      // a faint ring at the true blast radius — it happens on every kill, so
      // it stays quiet (thin, low alpha, 0.3s). The white flash is the beat;
      // the ring just says "that far."
      if (this.aoeRings.length < 24) this.aoeRings.push({ x: e.x, y: e.y, r: R, t: 0, life: 0.3 });
    }
  }

  // Cause of death (R32): the game-over line. Every damage path classifies
  // from (src, bossHit, cause) — `cause` only disambiguates the two
  // src=null, bossHit=true paths (Warden spores vs the shockwave).
  causeOf(src, bossHit, cause) {
    // b57 (device): this line was a hardcoded "the Warden's spores" — a shark
    // world told you you died to "spores." Each world's Warden now names itself.
    const noun = (this.theme && WARDEN_NOUN[this.theme]) || 'Warden';
    if (bossHit) return src ? 'the ' + noun
      : (cause === 'shockwave' ? "the " + noun + "'s shockwave"
        : "the " + noun + "'s attack"); // b59.67: the 'ball' (closing shoal) cause is gone with the compression — a lap kill is the shark's body, named by the noun
    if (src) return 'swarmed by the ' + src.kind + 's'; // "by the darts" reads as a swarm, not a board game (FE)
    if (cause === 'crack') return 'the crack in the floor'; // b59.27: name the verb that killed — the floor that bit back
    return 'the swarm';
  }

  damagePlayer(amount, src, bossHit = false, cause) {
    this.damageBody(this.player, amount, src, bossHit, cause);
  }

  // b59.32 Simulacrum: a hit AT a point lands on the body it threatens —
  // the closer of the two. Area-hazard detection stays main-based (the
  // bodies stand `CFG.deep.simulacrum.offset` apart); this decides which
  // pool pays when it lands.
  threatHit(x, y, amount, src, bossHit = false, cause) {
    const p = this.player;
    const ec = p.echo;
    if (ec && ec.alive && dist2(x, y, ec.x, ec.y) < dist2(x, y, p.x, p.y)) {
      this.damageBody(ec, amount, src, bossHit, cause);
    } else {
      this.damagePlayer(amount, src, bossHit, cause);
    }
    // b59.134: the friend is a SEPARATE body — a hazard that reaches your
    // skin can reach his too (his own radius, his own 0.5× dial). He
    // doesn't steal the hit from you; he just can't hide from it either.
    const k = p.kin;
    if (k && k.alive && !p.dashActive) {
      const kr = k.radius + 10;
      if (dist2(x, y, k.x, k.y) <= kr * kr) this.damageKin(amount, src);
    }
  }

  // b59.156 (device: "some aoe wardens don't hit the friend"): the friend is a
  // LIVE BODY who roams free, not a stat that trails your shadow. threatHit's
  // side-effect only reaches him within a ~20px window of the impact point, so
  // a Warden blast that lands ON him (while you're elsewhere) used to do
  // nothing. These helpers check the friend against the hazard's ACTUAL shape
  // (his own radius) and hit him through his one damage path — independent of
  // whether the hazard also reached the player. damageKin self-gates on his
  // own i-frames, so a verb that also reaches him via threatHit's window in
  // the same frame can't double-count.
  kinDisc(ax, ay, ar, amount, src) {
    const k = this.player.kin;
    if (k && k.alive && Math.hypot(k.x - ax, k.y - ay) < ar + k.radius) this.damageKin(amount, src);
  }
  kinSeg(x1, y1, x2, y2, halfW, amount, src) {
    const k = this.player.kin;
    if (!k || !k.alive) return;
    const dx = x2 - x1, dy = y2 - y1;
    const L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((k.x - x1) * dx + (k.y - y1) * dy) / L2));
    const cx = x1 + t * dx, cy = y1 + t * dy;
    if (Math.hypot(k.x - cx, k.y - cy) < halfW + k.radius) this.damageKin(amount, src);
  }

  // The one damage path, body-aware (b59.32 Simulacrum). `b` is the body
  // that takes the hit — the main, or the echo. Per-body: hp, invuln,
  // absence. Shared (one build, one run): the Ward shield, the hurt chain,
  // the beacon, the plating/berserk/wake modifiers, the death gates.
  damageBody(b, amount, src, bossHit = false, cause) {
    const p = this.player;
    // Remembered: while absent the body doesn't exist — nothing can hit it,
    // and a second shatter/true-death mid-absence is impossible by this gate.
    if (b.absentT > 0) return;
    // b59.127 Deep Slam: mid-dash, the body's i-frames are a 50/50 EXCHANGE
    // — it takes `share` of the body contact, and the creature it touches
    // takes the rest. Only body contact reaches here mid-dash (handleContacts
    // is the sole contact path, and every other hazard keeps its !dashActive
    // gate — the dash still stops shots and zones). The creature's half is
    // a normal "damage you deal" (it wears the OVERDRIVE / drum multipliers),
    // and the player's half runs through Ward / plating / thorns like any
    // other hit.
    if (p.stats.deepSlam && p.dashActive && src) {
      const share = CFG.deep.deepSlam.share;
      this.damageEnemy(src, amount * (1 - share));
      amount *= share;
    }
    // Ward (b57): the shield absorbs the next hit whole, then begins its
    // recharge. A beat of invuln after the pop so the next contact has room.
    // SHARED: one build carries one shield — it answers for both bodies.
    if (p.stats.ward && p.wardUp) {
      // b59.31 Ward/Bastion apex: the shield takes TWO hits before it pops.
      p.wardHitsLeft = (p.wardHitsLeft || 0) - 1;
      const popped = p.wardHitsLeft <= 0;
      if (popped) {
        p.wardUp = false;
        // max 10: 8s − 0.6s/level; the Ward/Aegis apex recharges 40% faster.
        p.wardT = Math.max(CFG.ward.minRecharge, (CFG.ward.recharge - (p.stats.ward - 1) * CFG.ward.rechargeStep) * (this.apex('ward') === 'aegis' ? 0.6 : 1));
        p.invuln = CFG.player.invuln;
        // b59.32: the pop's i-frame beat answers for whichever body the
        // shield protected — both, if the echo stands.
        if (p.echo && p.echo.alive) p.echo.invuln = CFG.player.invuln;
      }
      // b59.31 Ward/Mirror apex: the blocked hit comes straight back.
      if (src && this.apex('ward') === 'mirror') this.damageEnemy(src, amount);
      this.audio.play('ward');
      this.flash(0.1, '#8fd8ff');
      burst(this, b.x, b.y, '#8fd8ff', 10, 160, 0.35);
      return; // the hit never lands — no pain chain, no cause, no thorns
    }
    // (b59.147: Long Wake's 10% blunt is retired — the third slot is now
    // Wake Current, the trail pull.)
    // b59.31 Ablative Plating: flat % damage reduction, cap 80%. Apexes:
    // Shard reflects 20% of the absorbed damage back; Second Skin doubles
    // the plating while a Ward is up; Molten Core adds +15% below 25% HP
    // and scorches the attacker (the burn tick wears the same dps table).
    let armor = p.stats.armor;
    if (armor > 0) {
      if (this.apexChosen.plating === 'secondskin' && p.wardUp) armor *= 2;
      // the molten trigger reads the WOUNDED BODY's own pool (b59.32).
      if (this.apexChosen.plating === 'molten' && b.hp < b.maxHp * 0.25) {
        armor += 0.15;
        if (src && !src.boss) src.burnT = Math.max(src.burnT || 0, CFG.scorch.dur);
      }
      armor = Math.min(0.8, armor);
      const before = amount;
      amount *= 1 - armor;
      if (src && this.apexChosen.plating === 'shard') this.damageEnemy(src, (before - amount) * 0.2);
    }
    // Momentum/Berserk apex: at max stacks, take 20% less damage for 3s.
    if (p.berserkT > 0) amount *= 0.8;
    // Chained-hurt pain (R32): hits landing inside the window escalate, so a
    // swarm closing in feels like a spiral, not uniform chip. SHARED: the
    // run's pressure, not the body's.
    p.hurtChain += 1;
    p.hurtChainT = CFG.player.hurtChainWindow;
    const pain = 1 + Math.min(CFG.player.hurtChainCap, (p.hurtChain - 1) * CFG.player.hurtChainStep);
    this.lastCause = this.causeOf(src, bossHit, cause);
    this.lastHitClose = !!(src || bossHit); // b59.39: a body or the Warden ON you = a close death
    const wasSafe = b.hp >= b.maxHp * 0.5;
    b.hp -= amount * pain;
    b.hurtT = 0.25; // b59.33: the split HP bar — the wounded HALF flashes white (either body)
    // b59.31 Bloodfurnace/Last Flame apex: crossing below half HP IS the
    // moment — a burst of 1× shot damage within 100px, 2 glow refunded.
    if (wasSafe && b.hp < b.maxHp * 0.5 && this.apex('furnace') === 'lastflame') {
      this.gainGlow(2);
      for (const e of this.enemies) {
        if (e.dead || e.boss) continue;
        if (dist2(b.x, b.y, e.x, e.y) <= (100 + e.radius) ** 2) this.damageEnemy(e, p.stats.damage, false);
      }
      this.flash(0.2, '#ff7043');
      burst(this, b.x, b.y, '#ff7043', 16, 260, 0.5);
    }
    if (!p.stats.relentless) this.streak = 0; // a hit breaks the beacon (Relentless: not anymore)
    this.streakT = 0;
    b.invuln = CFG.player.invuln; // PER-BODY i-frames: the wounded body rests, the other stands
    this.addShake(7 + (pain - 1) * 10); // a full chain shakes ~50% harder than a lone hit
    this.flash(0.12 + (pain - 1) * 0.1, '#ff4d6d');
    burst(this, b.x, b.y, '#ff6b81', 12, 200, 0.4);
    this.audio.play('hurt');
    if (src && p.stats.thorns > 0) {
      this.damageEnemy(src, amount * p.stats.thorns);
      // b59.31 Thorns/Barbs apex: a quarter of what you reflect comes back as HP.
      if (this.apex('thorns') === 'barbs') b.hp = Math.min(b.maxHp, b.hp + amount * p.stats.thorns * 0.25);
      // b59.31 Thorns/Wounding Spines apex: the reflection brands the attacker
      // (its own burn tick, flat 4/s — the brand needs no Scorch card).
      if (this.apex('thorns') === 'spines' && src && !src.boss) {
        src.burnT = Math.max(src.burnT || 0, CFG.scorch.dur);
        src.spineBurn = true;
      }
    }
    if (b.hp <= 0) {
      if (this.stressMode) { b.hp = b.maxHp; return; } // b60: the bench can't fall — the bar just never empties
      // b59.32 Simulacrum: the other body IS the safety. The main falls and
      // the echo lives → the echo is promoted to "you" (it keeps its OWN
      // pool — a body lost is toughness lost). The echo falls → it's gone,
      // the run continues as the main. Both fall → the gates below.
      if (b === p && p.echo && p.echo.alive) {
        const ec = p.echo;
        burst(this, p.x, p.y, CFG.palette.player, 24, 240, 0.7); // the fallen body shatters
        this.flash(0.25, '#cfeaff');
        this.audio.play('deep'); // b59.32: the promotion is a deep moment — the voice marks it
        p.x = ec.x; p.y = ec.y;
        p.hp = ec.hp; p.maxHp = ec.maxHp;
        p.invuln = CFG.player.invuln; // a re-forming beat — the killer that dropped the main can't double-tap the survivor
        // b59.35 QA MINOR: the window belonged to the body that armed it —
        // that body fell. The survivor starts clean (the re-forming i-frame
        // beat already is the escape); no inherited free chain.
        p.dashChainT = 0; p.dashChainPending = false;
        p.echo = null;
        return;
      }
      if (b !== p) {
        // b59.32 FE P1-2: losing the echo is a PERMANENT −50% to the run's
        // texture — the beat can't be the smallest thing on screen. Bigger
        // burst in the echo's own mint, the deep's voice, a real flash.
        burst(this, b.x, b.y, CFG.deep.simulacrum.tint, 36, 280, 0.8); // the echo shatters
        this.flash(0.2, CFG.deep.simulacrum.tint);
        this.audio.play('deep');
        p.echo = null;
        return; // the run continues — "you" are still standing
      }
      // b59.134 (player: "Once per run revive mutation seems weird and
      // conflicts with revive depth card, remove" — FE concurs): Last
      // Light / Second Wind is RETIRED. The only second chance is
      // Remembered — earned at a gate, not rolled from the deck; a
      // revive that fires off an unmanaged meter is a coin flip on the
      // death frame, and the old gate order let it silently preempt
      // Remembered most of the time.
      if (p.stats.remembered && p.shattersLeft > 0) {
        // Remembered (deep card): you shatter, not die. Burn ALL your glow,
        // be absent 4s (R48: the old "Warden goes blind" note is gone with the dim),
        // re-form at half hp + 3s invuln. Not a re-light: no Fever.
        // b59.157 (player: "remove the requirements to need drive to not die"):
        // the 20-drive floor is GONE — the card only ever said "burning all your
        // drive" (a COST), never a minimum. The shatter works at any drive, even 0.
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

  // b59.103: the campaign's end — the player walked the finale gate.
  // Reuses the death flow's screen + record (stats, name, top-5, titles —
  // a completed run is the best run) but the moment is a door opening
  // upward, not a body falling: warm-white flash, rising chime, and the
  // route gains its last entry — The Surface.
  surface() {
    if (this.mode === 'gameover' || this.mode === 'surfacing') return;
    if (this.stressMode) return; // b60: the bench has no finale — its door out is pause → QUIT
    for (const m of this.motes) if (!m.dead) this.gainXp(m.value); // unclaimed light follows you, as at every gate
    this.motes = [];
    this.worldPath.push('surface'); // the route ends where it ends
    this.portals = [];
    this.arena = null;
    // b59.170 (player: "make going through the surface portal momentous, not
    // straight to the name screen"): the surface is a WORLD the player walks
    // OUT of, not a screen. mode='surfacing' runs the cinematic (render.js
    // drawSurfaceScene — a new landscape, the bodies walking into the sun in
    // their final form); the run only ends (finalizeSurface → the gameover
    // emit) after the walk freezes. The warm flash below IS the bloom.
    this.mode = 'surfacing';
    this.surfacing = {
      t: 0,
      frozen: false,
      music: false, // b59.174: set when the surface theme swells in at the fade
      hasFriend: (this.player.stats.kin || 0) > 0, // the friend walks if the card was taken — dead or not
      hasEcho: !!(this.player.echo && this.player.echo.alive), // the echo walks if it's still up
    };
    this.addShake(10);
    this.flash(0.6, '#fff3c4'); // warm white — the death flash stays red and reserved
    this.audio.stopMusic();
    this.audio.play('surface');
  }

  // b59.170: the end of the surface walk — the run is over, the name screen
  // loads over the frozen landscape. Emits the SAME gameover payload the old
  // surface() did (main.js owns the title/record/ceremony off it).
  finalizeSurface() {
    if (this.mode !== 'surfacing') return;
    this.mode = 'gameover';
    this.surfaced = true;
    this.emit('gameover', {
      depthTime: this.depthTime, kills: this.kills, // b59.125: score retired — depth + time are the record
      time: this.time, level: this.player.level, depth: this.depth,
      cause: 'surfaced', surfaced: true,
      path: this.worldPath.slice(), // the last entry is where you came UP
    });
  }

  die(causeOverride) {
    if (this.mode === 'gameover') return;
    if (this.stressMode) { this.player.hp = this.player.maxHp; return; } // b60: the bench is invincible — the door out is pause → QUIT
    this.player.hp = 0;
    this.mode = 'gameover';
    burst(this, this.player.x, this.player.y, CFG.palette.player, 40, 320, 1.0);
    this.addShake(20);
    this.flash(0.4, '#ff4d6d');
    this.audio.stopMusic();
    // b59.39: a death at point-blank — a body, or the Warden, on top of you —
    // lands CLOSE: a body-on-body thud under the power-down. Ranged kills
    // (the crack, the shockwave, the closing shoal) keep the quiet power-down.
    if (this.lastHitClose) this.audio.play('dieClose');
    this.audio.play('gameover');
    this.emit('gameover', {
      depthTime: this.depthTime, kills: this.kills, // b59.125: score retired — depth + time are the record
      time: this.time, level: this.player.level, depth: this.depth,
      cause: causeOverride || this.lastCause, // the last hit that landed (the killing blow); the debug DIE button passes 'debug' so a force-quit doesn't masquerade as a Warden kill (b59.141)
      path: this.worldPath.slice(), // the route: the last entry is where you fell
    });
  }

  gainXp(v) {
    // Knowledge Hoard: xpMult is the card level scaling (+8%/level).
    // b59.97: Hoard is a PASSIVE (max 5, no branch) — the Overstudy / Echo
    // apex multipliers are cut with the branch.
    this.player.xp += v * this.player.stats.xpMult;
  }

  dropMotes(e) {
    // b59.42 (player): ONE mote per kill, carrying the enemy's full worth —
    // the old spray (one mote per XP point, up to 28) read as clutter, and
    // the value travels in the mote now, not its count.
    const xp = Math.max(1, Math.round(e.xp * (1 + (this.depth - 1) * CFG.xp.depthXpScale)));
    const a = rand(0, TAU);
    const r = rand(0, 10);
    const m = { x: e.x + Math.cos(a) * r, y: e.y + Math.sin(a) * r, vx: rand(-20, 20), vy: rand(-20, 20), value: xp, radius: 6, color: CFG.palette.mote, bob: rand(0, TAU) }; // R59.4 (device): "the motes are too small" — 4 → 6
    if (chance(this.hpMoteChance())) m.hp = 1; // b59.169: the red health mote (no card = no chance)
    this.motes.push(m);
  }

  checkLevel() {
    const p = this.player;
    while (p.xp >= p.xpNext && this.pendingLevels < 40) {
      p.xp -= p.xpNext;
      this.grantLevel();
      // (b59.31's Hoard apexes — Compound / Echo — are cut with the branch,
      // b59.97: Hoard is passive, max 5, no split.)
    }
    if (this.pendingLevels > 0 && this.mode === 'playing') {
      if (this.stressMode) {
        // b60: the bench never pauses at a pick screen — the deck is already
        // maxed, so the pool can only roll the Vigor fallback. Consume the
        // picks quietly (the level steps already happened above; this is
        // RAD's effect, applied) and keep the benchmark running.
        while (this.pendingLevels > 0) {
          this.pendingLevels--;
          p.hp = Math.min(p.maxHp, p.hp + 50);
        }
        return;
      }
      this.levelUpOptions = rollOptions(this);
      this.mode = 'levelup';
      this.levelRing = 0;
      this.audio.play('levelup');
      this.emit('levelup', this.levelUpOptions);
    }
  }

  // One REAL level step: the level number, the xpNext curve, and the queued
  // card pick — the whole thing, or the step is a lie. checkLevel's XP loop
  // calls this per overflow; the debug +LV door calls it directly (b59.172,
  // device: "the debug level up lets me pick cards but doesn't increment my
  // level" — the old door only queued the pick, so the HUD number, the
  // per-level card ticks and the tracker's LEVELS table never moved).
  grantLevel() {
    const p = this.player;
    p.level++;
    // b59.116 (player): the increment is FLOORED at minStep (2) — the
    // pure exponential's early steps (0.6 … 1.9 through L14) snowballed
    // the build ahead of the Warden HP staircase. Iterative form:
    // xpNext grows by max(minStep, xpNext × (growth − 1)) each level.
    p.xpNext = Math.floor(p.xpNext + Math.max(CFG.xp.minStep, p.xpNext * (CFG.xp.growth - 1)));
    this.pendingLevels++;
  }

  // Build identity (1.1): the beacon ring tints toward the dominant stack —
  // highest card count, tie -> most recently picked. No card (or no tint
  // defined) = the classic gold. The ring is the build's face, not the body.
  // Inversion floor (FE R33): a HELD rule-inversion always telegraphs — the
  // ring is at least as cool as any one you carry (coolest wins). Without it
  // the dial lies about the exact builds it exists to celebrate (beam-6 +
  // a held max-1 would read as plain gold). Only the named max-1 inversions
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
    // R37: the deep's cards are rule-inversions — a held deep card always
    // telegraphs (band 316-344°). (b59.31: the pool's old max-1s are
    // max-8 now, so a held 1 is an early pick, not an identity; only the
    // deep's ten floor. b59.100: blackfeast retired; b59.134: lastlight
    // retired.)
    for (const c of DEEP_CARDS) {
      if ((this.mutCount[c.id] || 0) > 0 && (!floor || c.hue > floor.hue)) floor = c;
    }
    if (!m) return floor ? floor.tint : null; // a radiance-only build: gold, unless an inversion is held
    if (floor && floor.hue > m.hue) m = floor;
    return m.tint || null;
  }

  chooseMutation(i) {
    if (this.mode !== 'levelup' || !this.levelUpOptions) return;
    const m = this.levelUpOptions[i];
    // b59.31 (player): the last pick is the BRANCH. The card sits at level
    // max-1; instead of applying the final increment, open the 3-way apex
    // screen — the player's pick there IS the level-max upgrade.
    // b59.96 (player): the ceiling moved 10 → 8 — the branch is the 8th
    // pick (card at level 7); no per-level numbers changed.
    if (m.max === 8 && (this.mutCount[m.id] || 0) === 7) {
      this.apexCard = m;
      this.mode = 'apex';
      // b59.31 FE: give the ASCEND a beat — the deep-offer's dark breath,
      // not the routine level-up chime. A commitment, not a menu.
      this.audio.play('deep');
      this.emit('apex', m);
      return;
    }
    applyMutation(this, m);
    this.picks.push({ t: 'm', id: m.id }); // b59.113: the auto-save's replay log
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

  // b59.31: pick ONE of the card's three mutually-exclusive apex upgrades.
  // The card maxes at its max and leaves the pool; the choice is recorded
  // for the sim (apexChosen) and the run's story. b59.96: the count is the
  // card's OWN max (was hardcoded 10 — wrong the moment the ceiling moved).
  chooseApex(i) {
    if (this.mode !== 'apex' || !this.apexCard) return;
    const m = this.apexCard;
    const a = m.apex[i];
    if (!a) return;
    this.mutCount[m.id] = m.max;
    this.apexChosen[m.id] = a.id;
    this.lastMut = m.id;
    a.apply(this);
    this.picks.push({ t: 'a', id: m.id, apex: a.id }); // b59.113: the auto-save's replay log
    this.audio.play('upgrade');
    this.pendingLevels--;
    this.apexCard = null;
    if (this.pendingLevels > 0) {
      this.levelUpOptions = rollOptions(this);
      this.levelRing = 0;
      this.mode = 'levelup';
      this.emit('levelup', this.levelUpOptions);
    } else {
      this.levelUpOptions = null;
      this.mode = 'playing';
    }
  }

  // The deep's offer (R37, b59.31 recurring): this moment's 3 cards.
  // b59.148 (player): the decline slot is GONE — the deep's word is a
  // commitment; one of the three is taken (the moment is a gift, not a
  // tax). Owned cards leave the pool for the next offer.
  chooseDeep(i) {
    if (this.mode !== 'deepchoice') return;
    const c = this.deepOffer && i >= 0 && i < this.deepOffer.length ? this.deepOffer[i] : null;
    if (!c) return; // out of range: no branch, no state change (the moment stands)
    c.apply(this);
    this.mutCount[c.id] = 1; // beacon floor + build identity (not in the 20-card pool)
    this.deepChosen = c.id;
    this.picks.push({ t: 'd', id: c.id }); // b59.113: the auto-save's replay log
    this.audio.play('upgrade');
    this.mode = 'playing';
    this.flash(0.22, '#fff3c4'); // the light comes back
    this.audio.setDim(false); // the theatrical dim bed ends (R48: the deep choice is its only owner — the dim state is gone)
    this.audio.setIntensity(Math.min(1, this.depth / 8));
  }

  // b59.131 (player): THE RE-ROLL (deep) — the build is unwritten: every
  // mutation selected so far (level-up picks AND the apexes they branched
  // into) is undone, and the deck deals out 1.5× the count at random —
  // automatically (the re-roll doesn't ask). Deep cards are a separate
  // commitment: they stay (their stat flags survive the unwind, and their
  // pool ownership does too). Position/level/XP/echo survive — only the
  // build is rewritten. The deal runs the live deck's own machine
  // (rollOptions: weighted, coherence-nudged); card maxes hold, and a
  // re-dealt card that climbs to 8 auto-resolves a random apex (the
  // branch is part of the deal, not a question).
  rerollBuild() {
    const p = this.player;
    const made = this.picks.filter((pk) => pk.t === 'm' || pk.t === 'a').length;
    const target = Math.max(1, Math.round(made * 1.5));
    // 1) the unwind: the mutation state resets to a fresh pool (the
    //    deep-card stat flags are carried over — commitments, not
    //    mutations).
    const fresh = this.freshPlayer();
    const deepFlags = {};
    for (const k of ['wadded', 'remembered', 'hardlight', 'novaStep', 'bargain', 'deadfall', 'relentless', 'warDrum', 'deathThroes', 'simulacrum', 'afterstep', 'deepSlam']) deepFlags[k] = p.stats[k];
    p.stats = fresh.stats;
    for (const k in deepFlags) p.stats[k] = deepFlags[k];
    p.maxHp = fresh.maxHp;
    p.hpGain = 0;
    const mut = {};
    for (const c of DEEP_CARDS) if (this.mutCount[c.id]) mut[c.id] = 1; // deep ownership leaves the pool
    this.mutCount = mut;
    this.apexChosen = {};
    this.lastMut = null;
    this.picks = this.picks.filter((pk) => pk.t === 'd'); // the new deal is re-logged below
    // 2) the re-deal: 1.5× the selections on the live deck's own
    //    weighted machine (a random hand, but a coherent one).
    let dealt = 0, guard = 0;
    while (dealt < target && guard++ < target + 8) {
      const opts = rollOptions(this);
      const m = opts[(Math.random() * opts.length) | 0];
      if (m.max === Infinity) continue; // the Vigor pad (shape guard — the fresh pool never needs it)
      if (m.max === 8 && (this.mutCount[m.id] || 0) === 7) {
        // the branch: the 8th pick IS the apex — resolved at random
        const a = m.apex[(Math.random() * m.apex.length) | 0];
        this.mutCount[m.id] = m.max;
        this.apexChosen[m.id] = a.id;
        this.lastMut = m.id;
        a.apply(this);
        this.picks.push({ t: 'a', id: m.id, apex: a.id });
        dealt++;
        continue;
      }
      applyMutation(this, m);
      this.picks.push({ t: 'm', id: m.id });
      dealt++;
    }
    // b59.134 (QA catch): the friend is a LIVE BODY, not a stat — the stats
    // reset above can't unwind him. A hand that doesn't re-deal Friend
    // shatters him (the deal is the build; the build is the party).
    if (p.stats.kin === 0 && p.kin) {
      if (p.kin.alive) burst(this, p.kin.x, p.kin.y, '#fbb6f2', 18, 200, 0.5);
      p.kin = null;
    }
    // 3) the run is yours: only the build changed
    p.hp = Math.min(p.hp, p.maxHp);
  }
}
