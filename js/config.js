// config.js — all tuning in one place. Poke here to balance.

export const CFG = {
  player: {
    radius: 12,
    maxHp: 100,
    speed: 250,          // px/sec — beats every mob so kiting works
    invuln: 0.6,         // seconds of i-frames after being hit
    // Chained-hurt pain (R32): a hit landing within the window of the last one
    // "chains" — damage escalates per chained hit, so a swarm closing in feels
    // like a spiral (and "overrun" becomes a legible, avoidable state) instead
    // of uniform chip. The cap keeps a pinned player bounded.
    hurtChainWindow: 2,  // seconds
    hurtChainStep: 0.15, // +15% damage per chained hit (2nd hit in the chain)
    hurtChainCap: 0.4,   // ...capped at +40% (4th chained hit and beyond)
  },

  dash: {
    time: 0.16,
    speedMul: 3.2,
    cooldown: 0.9,
    invuln: 0.18,
    trailEvery: 0.008,
    // dash damage scales with your weapon (set in game.dashHit), not a flat number
    knockback: 340,      // initial knockback velocity (px/sec)
  },

  weapon: {
    fireRate: 2.4,
    damage: 12,
    projSpeed: 480,
    projRadius: 5,
    projLife: 1.4,
    projCount: 1,
    spread: 0.09,
    pierce: 0,
    aimRange: 900,
  },

  xp: {
    basePerLevel: 6,
    growth: 1.22,        // softened so evolves keep arriving (was 1.32)
    magnetBase: 120,       // light-mote pull radius (playtest: 78 felt small on a phone)
    magnetPull: 1100,
    // A caught mote's homing speed (R38): the pull that started can't be
    // dropped. Faster than any creature's drift so the commit reads as
    // "the light takes it", not "it's still falling".
    magnetLockSpeed: 320,
    depthXpScale: 0.5,   // +50% xp per depth past the first, so power keeps pace
  },

  // Glow: light is fuel. It decays constantly; kills and motes feed it. When it
  // fails (dim), the swarm loses you and you heal, but your reach and damage
  // halve — and flaring back re-light scatters everything near you.
  glow: {
    max: 100, start: 100, decay: 5,
    dimAt: 25, brightAt: 40,    // hysteresis so the state doesn't flap
    dimHeal: 6,                 // hp/s while dim (the cave heals the unlit)
    dimRangeMul: 0.5,           // aim range halves while dim
    dimDmgMul: 0.6,             // damage drops while dim
    loseDist: 250,              // while dim, enemies farther than this lose you
    driftMul: 0.25,             // lost enemies drift at this fraction of speed
    flare: { radius: 180, knockback: 320, dmg: 12 },
    gainMote: 1, gainKill: 8, gainWarden: 80,
  },

  // Lantern (R41): the banked-light repel aura. A gentle push, not a
  // vacuum: at level 3 (push 150) a husk (55) can't close in, a mote (94)
  // barely can, a dart (172) still gets through — bright is a position,
  // not a wall.
  lantern: {
    glowAt: 60,     // above this the light holds; below it the aura collapses
    radius: 100,    // level 1 rim (plus the enemy's radius)
    radiusStep: 40, // per extra level
    push: 70,       // px/s at the core, level 1
    pushStep: 40,   // per extra level
  },

  // Kill streak -> "beacon": keeps good play feeling like power.
  combo: {
    window: 2.6,         // seconds between kills before the streak breaks
    perKill: 0.05,       // streak value per kill (full beacon at 20)
    maxDamageBonus: 0.5, // +50% damage at full beacon
    scorePerSec: 60,     // extra score/sec at full beacon
  },

  depth: {
    every: 90,          // the Warden (the signature moment) comes at 1:30, not 2:00
    bossEvery: 1,
  },

  // Portal acts (R39): the Warden's death is the curtain. Its kill already
  // dissolved the field (clearField); a portal opens on the corpse and you
  // walk into it to descend — new depth, new world. While it stands, the 90s
  // clock is frozen and nothing spawns: a true breath, no pressure to enter.
  // The 90s Warden heartbeat is preserved: each act ends with the Warden at
  // the 90s mark of that depth (director.js).
  // Arena (R41, player directive): when the Warden arrives the cave closes a
  // hard rim around the fight. It ends kiting ("stop me from just running
  // away") and keeps the player in reach of the portal, which must open
  // inside it. Radius = fraction of the half-view diagonal, so the rim sits
  // just beyond what the camera shows — visible when you get close, and a
  // full sprint from the center takes ~1.3s on a phone. The Warden is never
  // clamped (it chases; the player is the one who gets cornered).
  arena: {
    scale: 0.75,
    // R41 Art spec (probe-verified): the wall's shared motion. The static
    // rim is a DIM definition line (world wall.rimA); the travelling pulse
    // is the wall's light (wall.pulseA) — together they stay under the
    // pickup floor in every world (a place, not a protagonist).
    wall: {
      riseIn: 0.7,        // s: the ring closes in from r*1.06 -> r, smoothstep
      sealFlash: 0.35, sealA: 0.30, // "the room seals" rim flash after rise-in
      pulseSpeed: 0.32,   // rad/s along the rim (slow — ambient, not urgency)
      pulseWidth: 0.5,    // rad (half-width of the gaussian pulse)
    },
  },

  portal: {
    r: 55,
    // R41: how far from the PLAYER the gate opens on a Warden's death. You
    // kill the Warden at point-blank range; opening on its corpse put the
    // descent under your feet (player: "almost immediately went in without
    // noticing"). 260px is a ~1.5-2s walk at base speed — a choice, plus a
    // gathering run through the clearField motes on the way.
    spawnDist: 260,
    // R41 Art spec: THE DESCENT — the fourth universal legibility cue.
    // Theme-neutral cool white in every world: the descent belongs to no
    // theme. The disc is source-over (it OCCLUDES the ground — a hole of
    // light, a threshold, not a stroke); the ring/halo is the gate's
    // presence and the brightest thing in the waiting room.
    visual: {
      color: '#cfeaff', halo: '#9fd8ff',
      grow: 0.6,              // s, easeOutBack (the gate pops open)
      discA: 0.68,            // opening disc, source-over
      haloA: 0.5, haloR: 3.2, // ×R, breathing
      breath: 2.1,            // rad/s, amplitude 0.12
      spin: 1.2, spin2: 1.3,  // outer arc / counter arc, rad/s
      ringW: 8,               // pre-ss
      openFlash: { a: 0.3, r: 1.6, life: 0.45 },
      edge: { m: 34, size: 25, pulse: 5, aBase: 0.6, aAmp: 0.35, glowR: 30 }, // off-screen chevron (cool-white twin of the red threat)
    },
  },

  // World themes (R39): every depth is a different world — pure surface
  // reskin (player, enemies, Warden, projectiles, motes, background); the
  // simulation underneath is byte-identical. Depth 1 is always 'neon' (the
  // original cave); depth 2+ is a random draw from `active` that never
  // repeats the world you're in. `active` grows as skins land (R40-R42);
  // `all` is the campaign's 11-world roadmap.
  themes: {
    all: ['neon', 'ember', 'garden', 'abyss', 'candy', 'frost', 'circuit', 'myth', 'pantry', 'starlight', 'inkwell'],
    // R40: Frost/Abyss/Inkwell land — the pool now spans warm, cold, dark
    // and near-monochrome, so any adjacent pair in a run is a hard contrast.
    active: ['neon', 'ember', 'frost', 'abyss', 'inkwell'],
    names: {
      neon: 'the Neon Cave', ember: 'the Ember Deep', garden: 'the Garden', abyss: 'the Abyss',
      candy: 'the Candyland', frost: 'the Frost', circuit: 'the Circuit', myth: 'the Myth',
      pantry: 'the Pantry', starlight: 'the Starlight', inkwell: 'the Inkwell',
    },
    // Per-world environment (R41 Art spec, probe-verified on the phone
    // model): brightness is IDENTITY — center pocket L* 26-41, abyss 15-20.
    // The R37 9-dL ceiling and the R40 12-16 ΔL band are dead: they were
    // probe-vs-black criteria the player failed twice ("invisible
    // background" ×2). ground layers: {tile, rgb, alpha (PC base; the phone
    // pays `vis` ×1.5), s (CSS px at bs 1), z (parallax), drift px/s, add
    // (false = source-over occluder)}. `neon` is absent here on purpose —
    // it keeps the per-depth ramp path with the brightened CFG.palette
    // bases; its environment lives in `neonEnv` below.
    worlds: {
      ember: {
        bg0: '#3a1a08', bg1: '#7a3610', hue: 20, vign: '#120400',
        // Ground layers: the tile bake (render.js makeTiles) owns the color —
        // it is baked into the canvas pixels; the table carries layout only.
        ground: [
          { tile: 'emberField', alpha: 0.05, s: 440, z: 0.06, drift: [4, 2.6], add: true },
          { tile: 'emberCrack', alpha: 0.12, s: 640, z: 0.12, drift: [0, 0], add: true },
        ],
        dust: { color: '#ffb47a', alpha: 0.065 },
        wall: {
          band: [18, 7, 3], bandW: 13, // obsidian with dim magma cracks
          rim: '#4a8a94', rimA: 0.25, rimW: 2, rimSide: 'inner', rimAdd: true,
          detail: 'crack', detailRgb: '#ff6a2a', detailA: 0.30, detailW: 1.4, detailGap: 34, detailAdd: true,
          pulse: '#ff9e3d', pulseA: 0.40,
        },
      },
      frost: {
        bg0: '#16233c', bg1: '#3a5c8c', hue: 215, vign: '#050a12',
        ground: [
          // R41 FE: the geode pockets are the farthest, biggest layer — the
          // non-repeating anchors that break the lattice's wallpaper grid.
          // 0.05 was invisible on the bright base (ΔL ~+3) — 0.09 reads as
          // wide soft light pools while staying under the lattice (0.105).
          { tile: 'geode', alpha: 0.09, s: 900, z: 0.05, drift: [2, 1.5], add: true },
          { tile: 'frostFern', alpha: 0.075, s: 440, z: 0.06, drift: [4, 3], add: true },
          { tile: 'iceLattice', alpha: 0.105, s: 560, z: 0.12, drift: [0, 0], add: true },
        ],
        dust: { color: '#cfe8ff', alpha: 0.065 },
        wall: {
          band: [12, 22, 40], bandW: 12, // a ring of ice pillars
          rim: '#cfe8ff', rimA: 0.12, rimW: 2.2, rimSide: 'inner', rimAdd: true,
          detail: 'pillar', detailRgb: '#e8f6ff', detailA: 0.45, detailW: 2.4, detailGap: 26, detailAdd: true,
          pulse: '#dceeff', pulseA: 0.22,
        },
      },
      abyss: {
        bg0: '#050e10', bg1: '#0e2b30', hue: 190, vign: '#010404',
        ground: [
          { tile: 'farLights', alpha: 0.045, s: 900, z: 0.05, drift: [3, 2], add: true },
          { tile: 'strata', alpha: 0.08, s: 400, z: 0.12, drift: [0, 0], add: true },
        ],
        dust: { color: '#6fd8c8', alpha: 0.06 },
        wall: {
          band: [1, 6, 7], bandW: 15, // pressure-dark; light bends around it
          rim: '#4fd2c0', rimA: 0.15, rimW: 2, rimSide: 'outer', rimAdd: true,
          detail: 'farlight', detailRgb: '#3a9a8c', detailA: 0.25, detailW: 7, detailGap: 0, detailAdd: true,
          pulse: '#6fe8d8', pulseA: 0.28,
        },
      },
      inkwell: {
        bg0: '#2b1c0b', bg1: '#5e4222', hue: 35, vign: '#0b0703',
        ground: [
          { tile: 'inkGrain', alpha: 0.07, s: 320, z: 0.08, drift: [0, 0], add: true },
          // the one source-OVER layer in the campaign: near-opaque deep-
          // indigo ink washes (a source-over darkening can only reach the
          // wash's own luminance, so the blotches must go deep to read)
          { tile: 'wash', alpha: 0.85, s: 640, z: 0.10, drift: [0, 0], add: false },
        ],
        dust: { color: '#d8c8a8', alpha: 0.065 },
        wall: {
          band: [24, 15, 7], bandW: 12, // the edge of the study
          rim: '#3c3480', rimA: 0.75, rimW: 1.8, rimSide: 'inner', rimAdd: false,
          detail: 'inkline', detailRgb: '#57509e', detailA: 0.40, detailW: 1, detailGap: 0, detailAdd: false,
          pulse: '#8f8fd8', pulseA: 0.40,
        },
      },
    },
    // The Neon Cave (reference): same visibility pass, NO shape change.
    // Base comes from CFG.palette (brightened; the per-depth ramp stands).
    neonEnv: {
      vign: '#03040c',
      ground: [
        { tile: 'fracA', alpha: 0.07, s: 440, z: 0.06, drift: [5, 3.2], add: true },
        { tile: 'fracB', alpha: 0.22, s: 760, z: 0.12, drift: [0, 0], add: true },
      ],
      dust: { color: '#8fb4ff', alpha: 0.07 },
      wall: {
        band: [6, 9, 26], bandW: 12, // obsidian ring, cool seam
        rim: '#6f8fff', rimA: 0.18, rimW: 2, rimSide: 'inner', rimAdd: true,
        detail: 'seam', detailRgb: '#8fb4ff', detailA: 0.30, detailW: 1.2, detailGap: 40, detailAdd: true,
        pulse: '#9fbfff', pulseA: 0.35,
      },
    },
  },

  spawn: {
    initialDelay: 1.0,
    maxConcurrent: 120,  // a horde you can see the edges of, not a wall
    intervalFloor: 0.25, // seconds — holds 45-58 concurrent in minutes 5-10 (measured)
    intervalMax: 3.0,
    calm: 2.5,           // seconds of no normal spawns after a Warden dies (breath, then refill)
  },

  // Within-depth rhythm: pressure and release around each Warden. The 90s
  // between bosses used to be one flat texture (FE); with the wardens varied
  // (R28) and the environment shifting (R27), within-depth pacing was the last
  // samey spot. A RATE envelope on normal spawns over the post-boss window
  // (Warden death -> next Warden; depth 1 has no boss, so the window IS the
  // depth — depthTimer from 0):
  //   quiet: x0.5 for `quiet` s — the exhale; continues the 2.5s post-kill
  //          calm (no spawns at all) so the release reads as a real breath
  //   surge: ramps 0.5 -> 1.25 over `surge` s — pressure building
  //   siege: ONE heavy batch of 4-6 (tanky-weighted) at `siegeAt` of the
  //          window — the single visible "wall you break" that makes the arc
  //          legible. No repeats.
  //   hold:  x1.1 until the Warden lands as the finale.
  // The multiplier only ever SHRINKS the spawn interval toward intervalFloor
  // (it's divided in before the floor clamp, see director.js), so it cannot
  // push the horde past what the floor already allows.
  rhythm: {
    quiet: 12,         // s of x0.5 from the Warden's death
    quietMul: 0.5,
    surge: 20,         // s to ramp 0.5 -> 1.25
    surgeMul: 1.25,
    siegeAt: 0.55,     // fraction of the window where the one-shot siege lands
    siegeN: 5,         // batch size (spawned 4-6)
    holdMul: 1.1,
  },

  creatures: {
    mote:    { hp: 16,  speed: 94,  dmg: 14, radius: 12, xp: 1,  color: '#5fd7ff', weight: 11 },
    dart:    { hp: 9,   speed: 172, dmg: 8,  radius: 9,  xp: 1,  color: '#8dff9a', weight: 9,  unlock: 40 },
    husk:    { hp: 85,  speed: 55,  dmg: 18, radius: 20, xp: 4,  color: '#b48bff', weight: 6,  unlock: 90 },
    spitter: { hp: 32,  speed: 88,  dmg: 8,  radius: 14, xp: 3,  color: '#ff6ad5', weight: 7,  unlock: 140, ranged: true },
    warden:  { hp: 5000, speed: 120, dmg: 22, radius: 40, xp: 40, color: '#ff5252', boss: true },
  },

  warden: {
    hpGrowth: 1.5,       // Warden hp = base × 1.5^(depth-1): exponential, so the fight stays a
                         // constant-size event against multiplicative builds (linear can't win
                         // that race — measured). Depth 1-2 wardens get easier, late ones don't shrink.
    chargeSpeed: 520,
    radialShots: 18,
    summon: 6,
    summonAtPlayer: 0.3, // chance a summon drops near the player (so you can't hide)
    blindSummon: { every: 3, n: 2 }, // while blind it stirs the dark: killable motes, so a dimmed player can re-light mid-fight
    // Archetype verbs: each depth band adds ONE verb to the shared pool (A1 d1-3 /
    // A2 d4-6 / A3 d7+, assigned in spawnWarden) so a repeat Warden is not "the
    // same three moves with a new HP bar" (FE variety directive). Same red silhouette.
    shockwave: { radius: 300, speed: 460, telegraph: 0.7, dmg: 16 }, // A2+: expanding "don't be HERE" ground ring; dmg is BASE, × depthScale.dmg at fire
    phase: { duration: 1.2 }, // A3 only: untargetable drift — evasion, not a freeze (a frozen ghost reads as a bug)
  },

  fx: {
    maxParticles: 520,
    maxMotes: 420,
    shakeDecay: 4.5,
    hitStop: 0.03,
    killBurst: 14,
  },

  // The deep's moment (R37): after the Nth Warden KILL, once per run, the
  // arena takes a breath of dark and offers one of three strategy-reshaping
  // cards (or a decline). FE R37: the kill — not the spawn — is the release
  // beat; once-per-run because a 10th-Warden repeat would fire in most runs'
  // final minute with no runway left for the new strategy.
  deep: {
    wardenKill: 5,
    shatters: 3,          // Remembered: shatters per run
    shatterGlow: 20,      // Remembered: minimum glow to shatter (not die)
    shatterGap: 4,        // Remembered: seconds of absence
    nova: { interval: 1.0, dmgMul: 2.4, radius: 160 }, // Crown of Light
    hardlightKillGlow: 2, // Hard Light: kill glow (motes +1 / Warden +80 unchanged)
  },

  palette: {
    // R41 visibility pass: the reference cave is LAMP-LIT (L* 36.3 center on
    // the phone), not the near-black state the player reported invisible.
    bg0: '#182450',
    bg1: '#2c4a8c',
    player: '#ffd36a',
    playerCore: '#fff3c4',
    mote: '#b6ff9e',
    proj: '#fff0b0',
  },
};
