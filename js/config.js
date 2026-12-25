// config.js — all tuning in one place. Poke here to balance.

export const CFG = {
  // World / canvas
  world: {
    // The arena is the canvas size; we render a slightly larger camera window
    // around the player so the arena feels infinite but bounded by the edges.
    edgeGlow: 0.35,
  },

  player: {
    radius: 12,
    maxHp: 100,
    speed: 245,          // px/sec
    hpPerLevel: 0,       // flat hp gained per level (from mutation)
    invuln: 0.8,         // seconds of i-frames after being hit
    startWeapon: { damage: 12, fireRate: 2.4, projSpeed: 460, projRadius: 5, projCount: 1 },
  },

  dash: {
    time: 0.16,          // seconds the dash lasts
    speedMul: 3.2,       // speed multiplier while dashing
    cooldown: 1.0,       // seconds
    invuln: 0.18,        // i-frames at the start of the dash
    trailEvery: 0.008,   // seconds between trail ghosts
  },

  weapon: {
    fireRate: 2.4,       // shots / sec
    damage: 12,
    projSpeed: 460,
    projRadius: 5,
    projLife: 1.4,       // seconds
    projCount: 1,
    spread: 0.09,        // radians between multi-shots
    pierce: 0,
    aimRange: 900,
  },

  xp: {
    basePerLevel: 6,     // motes needed for level 2
    growth: 1.32,        // multiply xp required each level
    magnetBase: 70,      // base pickup radius
    magnetPull: 900,     // how hard motes are sucked in
    moteValue: 1,
  },

  depth: {
    every: 120,          // seconds per depth (2 min)
    bossEvery: 1,        // a Warden at each new depth
  },

  spawn: {
    initialDelay: 1.2,
    maxConcurrent: 220,
  },

  // Creature archetypes. hp/speed/dmg scale with depth in the director.
  creatures: {
    mote:   { hp: 18,  speed: 92,  dmg: 10, radius: 12, xp: 1,  color: '#5fd7ff', weight: 10 },
    dart:   { hp: 10,  speed: 168, dmg: 8,  radius: 9,  xp: 1,  color: '#8dff9a', weight: 8,  unlock: 45 },
    husk:   { hp: 95,  speed: 54,  dmg: 18, radius: 20, xp: 4,  color: '#b48bff', weight: 6,  unlock: 95 },
    spitter:{ hp: 34,  speed: 86,  dmg: 8,  radius: 14, xp: 3,  color: '#ff6ad5', weight: 6,  unlock: 150, ranged: true },
    brood:  { hp: 46,  speed: 74,  dmg: 12, radius: 16, xp: 3,  color: '#2fe6a8', weight: 5,  unlock: 210, splits: 2 },
    warden: { hp: 900, speed: 66,  dmg: 22, radius: 40, xp: 40, color: '#ff5252', boss: true },
  },

  warden: {
    chargeSpeed: 520,
    radialShots: 18,
    summon: 6,
  },

  fx: {
    maxParticles: 520,
    shakeDecay: 4.5,
    hitStop: 0.03,       // seconds of freeze on a kill
    killBurst: 14,
  },

  palette: {
    bg0: '#04050e',
    bg1: '#0a0e24',
    player: '#ffd36a',
    playerCore: '#fff3c4',
    mote: '#b6ff9e',
    proj: '#fff0b0',
  },
};
