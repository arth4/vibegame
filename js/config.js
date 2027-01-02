// config.js — all tuning in one place. Poke here to balance.

export const CFG = {
  player: {
    radius: 14,        // R47 PLAYER CALL (device): "the player is a little bit
                       // small" — +17% body. Collision + magnet key off this
                       // one number.
    // b59.28 (player directive): the player's DRAWN size, one global
    // constant — screen-INDEPENDENT. The b57 phone floor (draw the head at
    // min 9 CSS px, i.e. pr = max(radius, 9/(1.35·S)) for objects / 9/S for
    // glow) is retired: it made the player 1.4-1.9× bigger on phones only,
    // so the R59.21 "Warden ≥ 1.5× the player" floor held at PC scale but
    // FAILED on device (the circuit CPU measured 1.39× at phone scale —
    // "the warden does not adhere to the strict rule"). A global scale is
    // scale-invariant: the same ratio on every screen, so the size probe
    // (measured at PC scale) is honest again. 1.5: the bare sim radius
    // draws a ~9px phone head — the b57 "too small to track" zone — while
    // 1.5 draws a ~14px head (glow) / ~19px (object), clear of it. Hitbox
    // stays 14 (draw-only, the b57 precedent).
    drawScale: 1.5,
    maxHp: 100,
    speed: 290,          // px/sec — beats every mob so kiting works. R46
                         // PLAYER CALL (live device test): "the starting
                         // movement speed feels really slow now" — 250 read
                         // as sluggish at the arena's scale; +16% base.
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
    // b59.31 (player): the base cooldown DOUBLED (0.9 → 1.8) — the dash is
    // committed early, and the Coolant passive (−10%/lvl, additive, max 5)
    // buys the classic 0.9s back.
    cooldown: 1.8,
    invuln: 0.18,
    trailEvery: 0.008,
    // b59.148 (player): the dash's pushes are retired — the base body-check
    // (340) with the b59.127 base hit, and the flare's shove (620) the same
    // build (undocumented). The dash is a pure phase: it touches nothing
    // except card-owned strikes. Detonations keep their own numbers
    // (Nova Step 800, Deadfall 300 — they are blasts, not body-checks).
  },
  // b59.33 (player): Afterstep — the follow-up dash window. A dash leaves this
  // long to dash again (a free second phase). The cooldown runs normally
  // during the window (skipping it costs nothing); chaining it restarts it.
  afterstep: { window: 1.0 },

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

  // b59.134 (player: "Spend 80 drive summon a friend..." + FE fold), b59.144
  // (player: "he should NOT be just stuck to the player"): the friend is a
  // FREE companion — he roams on his own, bound by three rules: (1) stay
  // within maxDist of you (the leash), (2) shoot the closest enemy, (3) run
  // from the closest enemy (without breaking the leash). A player dash
  // carries him along (same direction); past teleportDist (3× maxDist) he
  // snaps back to your side. He takes half damage (a friend who shatters
  // every 10s is a funeral, not a friend); the Warden never aims at him.
  kin: {
    cost: 80,           // drive, every summon (the meter cost the FE kept: a real bill)
    respawnDelay: 2,    // s he stays dead before the game tries to pay again
    radius: 30,         // b59.144 (device: "too small" → 4× (40), then "a tiny bit big": 75% → 30; was 10)
    maxDist: 200,       // b59.144 (player): the LEASH — he roams free but tries to stay within this of you (was the fixed rear-arc gap)
    teleportDist: 600,  // b59.144: 3× maxDist — if he drifts past this, he snaps back to your side
    spawnDist: 100,     // where he appears (behind your heading) at the summon
    fleeR: 200,         // nearest enemy closer than this: run away (was 90; raised on device — too small to read as evasion, the Warden in particular rarely closes to 90 on a trailing friend)
    dmgTaken: 0.5,      // FE fold: everything that could hit you hits him at half
    hpBase: 30,         // + hpStep per card level (lv8 = 100) — base was 60, step was 30 (device: too much health)
    hpStep: 10,
    dmgBase: 1.0,       // × your shot damage (lv8 = 2.75× — under any real Split stack,
    dmgStep: 0.25,      //   per the FE flag: his value is the decision, not the total)
    spawnInvuln: 1.0,   // a breath of grace at the summon
  },

  // b59.134 (player: "Satellite balls that circle you..."), b59.144 (device:
  // "the moon orbits way too close" + "too small" + "the moon has a push? I
  // didn't want that"): the bite IS the tooth — one shot of damage per
  // contact-enter, NO shove (the FE fold's spiked-ring push is gone; the
  // Spike Ring apex re-homed from shove-power to bite damage). Orbits at
  // 1.5× the friend's distance (the player's pick), 4× bigger.
  moons: {
    radius: 300,        // b59.144: 1.5× the friend's distance (was 70 — "way too close"; the player picked 300 over 200)
    size: 24,           // b59.144 (device: "too small"): 4× bigger (was 6)
    speed: 2.2,         // rad/s
  },

  xp: {
    basePerLevel: 6,
    minStep: 2,          // b59.116 (player: "the xp required per level increases as
                         // currently but always at least by 2"): the per-level
                         // INCREMENT is floored — game.js updates
                         // xpNext += max(minStep, xpNext × (growth − 1)) instead of
                         // the pure exponential. The old curve's early increments
                         // (0.6 … 1.9 through L14) let the build snowball ahead of
                         // the Warden HP staircase; the floor slows the ramp.
    growth: 1.10,        // b59.90 (player): 1.22 → 1.05 flattened it —
                         // b59.92 (player: "a bit too drastic"): 1.05 → 1.10,
                         // the halfway point (L1→2 6, L10→11 14, L20→21 34):
                         // evolves stay frequent, the late game gets a real
                         // ramp again (was 1.05, before that 1.22, 1.32)
    magnetBase: 90,        // light-mote pull radius (R56: 120→90 — the R38 lock
                           // guarantees a started pull always collects, so the
                           // old "safe" radius no longer earns its reach)
    magnetPull: 1100,
    // A caught mote's homing speed (R38): the pull that started can't be
    // dropped. Faster than any creature's drift so the commit reads as
    // "the light takes it", not "it's still falling".
    magnetLockSpeed: 320,
    depthXpScale: 0.5,   // +50% xp per depth past the first, so power keeps pace
  },

  // Glow: light is POWER, not survival (R48 player directive: the dim state
  // — dim heal, weak strikes, lost-sight, the blind Warden, the dim bed —
  // was a hidden state a first-time player could never see, so it could
  // only feel like the game breaking. "No dim bonuses or weird enemy
  // interactions; only keep bonuses when you have +X glow.") The meter
  // stands: kills and motes feed it, it decays, the bar is on screen.
  // At overdriveAt or above you are in OVERDRIVE: your light hits +20%.
  // Below: nothing. No penalty, no hidden state — glow 0 is simply "no
  // bonus". (b57 device rename: the state was BRIGHT — the player wanted a
  // neutral name and the state pulled out of the mutation pool's focus.)
  glow: {
    max: 100, start: 100, decay: 5,
    overdriveAt: 60,            // OVERDRIVE threshold
    overdriveDmgMul: 1.2,       // +20% damage while OVERDRIVE (player-confirmed)
    flare: { radius: 180, knockback: 320, dmg: 12 }, // shatter/re-light nuke
    gainMote: 1, gainKill: 8, gainWarden: 80,
  },

  // b57 (device rework): the three BRIGHT-focused cards left the state's
  // shadow for novel mechanics of their own.
  finisher: { below: 0.5, mul: 0.5 }, // Finisher: +50%/level to creatures below half vitality (b59.157: was +75%; additive in the b59.157 damage pool)
  scorch: { dps: 4, dur: 2 },          // Scorch: shots apply a burn — 4 dps/level for 2s (no boss)
  // b59.124 (player, device: "the staring shield cooldow is too good — start
  // at 1min and improve from there"): the shield starts as a RARE big save —
  // 60s at L1, −5s per level, max 8 (the card's cap; the old "max 10"
  // comment was stale): 60 → 55 → 50 → 45 → 40 → 35 → 30 → 25s. Investment
  // genuinely pays off, but the shield is never a per-hit answer.
  ward: { recharge: 60, rechargeStep: 5, minRecharge: 25 },
  // b59.31 Flare Dash is max 10 now: per level the drive cost drops (20 → 11),
  // the burn reach grows, and the burn hits harder.
  flareDash: { baseCost: 20, costStep: 1, minCost: 10, baseReach: 58, reachStep: 4, baseDmg: 4, dmgStep: 0.25 },
  // Delayed Fuse (b57 player idea): dashing leaves a bomb at the dash
  // origin — a short fuse, then a blast. Per level: more damage AND a wider
  // ring. The ring is the telegraph: you can see where your floor is live.
  // R59 (device): "the bombs should do much more damage given the
  // difficulty of hitting enemies with them — base bomb damage like 10x
  // the base player projectile damage": 30 → 120 (weapon.damage 12 × 10),
  // step keeps the 50% ratio.
  dashBomb: { fuse: 3, dmg: 120, dmgStep: 60, radius: 90, radiusStep: 25, knockback: 260, maxLive: 4 },
  // Chain Arc (b57): a landed shot arcs to the nearest OTHER creature,
  // striking it for a fraction of the shot's own damage (so beam, oversize
  // and the streak all ride along). Level 2: a higher fraction AND the arc
  // itself hops a second time.
  arc: { range: 160, mul: 0.5 },
  // Boomerang (b57): a shot that has flown 45% of its range turns home and
  // can strike again on the way back. Level 2: the return leg hits ×1.5.
  boomerang: { turn: 0.45 },
  // b59.136 (player, device: "Don't like gravity well mutation, remove"):
  // the corpse well is retired (the card + its sim + its draw are gone).
  // Seismic's Faultline apex takes over the placed-hazard job:
  seismic: {
    // b59.136 (player picked the apex): the dash's shockwave leaves a
    // crack line through the dashing body's position, along the dash
    // direction. Creatures crossing the band take 1× shot damage ONCE
    // (per line, per creature — the dashHit ledger grammar). Bosses are
    // exempt, same as the wave itself (the deck's boss-exclusion
    // convention). A line YOU place, on a dash you already pay for.
    fault: { len: 280, halfW: 15, dur: 2 },
  },
  // b59.44 (player: "maybe overload costs drive?"): the meter-gated big
  // swing. Every 9th shot becomes a beam when you can PAY — the cost is the
  // card: feed the meter and the beat keeps coming, run it dry and it goes
  // quiet. Cost rides the Flare Dash shape (20, −1/level).
  overload: { every: 9, cost: 20, costStep: 1, dmgMul: 3, dmgStep: 0.25, halfW: 14, len: 900, stun: 0.4, life: 0.25, alDur: 3.5, alDps: 6, alHalfW: 8 }, // b59.44 (FE sign-off): Afterlight — the beam's light lingers: a 3.5s burning cut, 6 dps to anything crossing it (the Warden included). The cut is the rule, the 6 is garnish (FE: if it were a damage engine the floor would out-shine the gong)
  // b59.44 Presence: the proximity field — everything in range takes
  // +12%/level from you. A field, not a shot: it reaches the Warden from
  // level 1 (standing next to it is the cost — its body bites 26 on the
  // 0.6s contact cadence). No card in the deck special-cases the boss.
  presence: { radius: 140, step: 0.12, halo: 220, hazeSlow: 0.10 },
  // b59.28 (player: "only the Warden does projectiles, it's not as
  // valuable") — Parry retired; Slipstream takes its slot: dashing leaves a
  // wake, +30% move speed. b59.31 (max 10): wake 1.3× + 0.02/level,
  // duration 1.2s + 0.1s/level.
  slipstream: { speedBase: 1.3, speedStep: 0.02, durBase: 1.2, durStep: 0.1, current: { radius: 100, strength: 160 } }, // b59.147 Wake Current: the last dash's path is a pull line — creatures within `radius` are dragged to the nearest point on it at `strength` px/s (Warden-exempt, live while the wake is)
  // Long Shot (b57, skill): distance is damage — the farther a shot has
  // flown when it lands, the harder it hits (+100% per level at 600px).
  // Kiting stops being just survival; it's a damage source.
  // b59.150 Long Barrel apex: the round swells `grow` over the same 600px.
  // b59.156 (device: 300px was "not very far"): full bonus at the far rim —
  // a shot must fly ~600px of its 672px max to hit the ceiling.
  range: { px: 600, grow: 0.5 },
  // b59.31 Kill Momentum: +4% damage per live stack per card level; a stack
  // expires 2s after the last kill; max 10 stacks.
  momentum: { stackDmg: 0.04, maxStacks: 10, decay: 2 },

  // Kill streak -> "beacon": keeps good play feeling like power.
  combo: {
    window: 2.6,         // seconds between kills before the streak breaks
    perKill: 0.05,       // streak value per kill (full beacon at 20)
    maxDamageBonus: 0.5, // +50% damage at full beacon
  }, // b59.125: the beacon's scorePerSec is retired with the score (the damage bonus + glow stay)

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
    // b59.28 (player device call: "increase the radius of the walls for the
    // warden fight, maybe 1.5X"): the fight room is the boss's stage — the
    // bigger it is, the more room the boss's moves (charge lines, radial
    // rings, the ball, the stomp cracks) have to breathe, and the more room
    // the player has to answer them. The rim stays view-relative, so the
    // multiplier scales on every screen.
    bossMul: 1.5,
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

  // b59.170: THE SURFACE (the finale's new world). A dedicated cinematic the
  // player walks through before the run ends: a warm BLOOM (the reveal), a
  // long-lens WALK (the figures start big and close and shrink by perspective
  // to dots, then vanish into the light), a short HOLD on the frozen empty
  // landscape, and then the name screen loads over the freeze. Shared by
  // game.js (the sim timeline) and render.js (the scene) so the two never
  // drift. NO skip (player ruling) — the length is the only knob.
  // b59.174 (player, after watching the b59.170 finale on the device):
  // "more length — hold the white screen 4s, then fade to the surface scene
  // with nice music playing. After 4s the characters spawn, and their walk
  // to the sunset takes 5s." The full ceremony, in order: WHITE (4s of
  // white at the threshold) → FADE (2s into the landscape; the surface's
  // own music swells in on the same 2s) → the field stands EMPTY for the
  // rest of the spawn beat → the figures SPAWN and the long-lens WALK
  // (5s) runs → freeze → HOLD → the name screen over the freeze.
  // spawn is measured FROM THE FADE's start (the player's own sequence).
  surface: {
    white: 4,     // s, the white screen held at the threshold
    fade: 2,      // s, white → the surface scene (the music's fade-in matches)
    spawn: 4,     // s, from the fade's start, the field is empty before the figures spawn
    walk: 5,      // s, the long-lens walk into the sun (freeze at white+spawn+walk)
    hold: 1.0,    // s, the frozen empty landscape held before the name screen
  },

  // World themes (R39): every depth is a different world — pure surface
  // reskin (player, enemies, Warden, projectiles, motes, background); the
  // simulation underneath is byte-identical. Depth 1 is always 'neon' (the
  // original cave); depth 2+ is a random draw from `active` that never
  // repeats the world you're in. `active` grows as skins land (R40-R42);
  // `all` is the campaign's 20-world roadmap.
  themes: {
    all: ['neon', 'ember', 'garden', 'abyss', 'candy', 'frost', 'circuit', 'myth', 'pantry', 'starlight', 'inkwell', 'ocean', 'numbers', 'desert', 'microbe', 'space', 'storm', 'swamp', 'crystal', 'mecha'],
    // R40: Frost/Abyss/Inkwell land — the pool now spans warm, cold, dark
    // and near-monochrome, so any adjacent pair in a run is a hard contrast.
    // R42: Candyland/Starlight/Circuit land — the campaign's first
    // SOLID-OBJECT worlds (fill + edge, no halos; the player directive that
    // not everything is a glowy blob).
    // R43: +4 SOLID-OBJECT worlds (ocean/garden/myth/pantry) — the second
    // object batch. ocean is the campaign's first `tune:` consumer.
    // R44: +4 (numbers/desert/microbe/space) — the third batch: a
    // typographic pattern world (numbers), two solid-object worlds (desert,
    // microbe), and the campaign's celestial-glow world (space). space is the
    // second `tune:` consumer.
    // R45: +4 (storm/swamp/crystal/mecha) — the campaign reaches its
    // 20-world goal. storm is the third `tune:` consumer (dense + fast).
    active: ['neon', 'ember', 'frost', 'abyss', 'inkwell', 'candy', 'starlight', 'circuit', 'ocean', 'garden', 'myth', 'pantry', 'numbers', 'desert', 'microbe', 'space', 'storm', 'swamp', 'crystal', 'mecha'],
    // Place nouns (FE's R40 condition): a name you can die "in". The R43
    // object batch gets real places — "the Myth" was an abstraction.
    // b59.30 (player, device): "the name above portals is different to the
    // actual name of the stage — why have two names? Consolidate." This is
    // now the ONE place-name table: the portal gate signs, the depth toast,
    // and the game-over route line all read it (flavor.js placeName
    // delegates here). The R58 device call stands — no "the" prefix, the
    // names read as PROPER places ("Open Water", not "the Open Water"),
    // and the R58 rename (abyss → Hadal) is kept. inkwell → Study was
    // walked back in b59.65 (player: "I preferred when the study was
    // called inkwell") — the world is the INKWELL again.
    names: {
      neon: 'Neon Cave', ember: 'Ember Deep', garden: 'Undergrowth', abyss: 'Hadal',
      candy: 'Candyland', frost: 'Frost Hollow', circuit: 'Circuit', myth: 'Marble Temple',
      pantry: 'Picnic', starlight: 'Starlight', inkwell: 'Inkwell', ocean: 'Open Water',
      numbers: 'Blackboard', desert: 'Dune Sea', microbe: 'Petri Dish', space: 'Asteroid Belt',
      storm: 'Tempest', swamp: 'Bog', crystal: 'Geode', mecha: 'Foundry',
      // b59.103: the finale gate's label — the route's end is a place name
      // like every other gate (the gate grammar holds: a labelled door).
      surface: 'The Surface',
    },
    // Per-world environment (R41 Art spec, probe-verified on the phone
    // model): brightness is IDENTITY — center pocket L* 26-41, abyss 15-20.
    // The R37 9-dL ceiling and the R40 12-16 ΔL band are dead: they were
    // probe-vs-black criteria the player failed twice ("invisible
    // background" ×2). ground layers: {tile, rgb, alpha (PC base; the phone
    // pays `vis` ×1.5), s (CSS px at bs 1), z (parallax), drift px/s, add
    // (false = source-over occluder)}. b59.22 (player: the parallax
    // SOLID FLOOR): the ground IS the close reference — every ground layer
    // in every world sits at z = 1.0 (the player stands on it, so it moves
    // at world speed, 1:1). The old generic near-dust layer (NEAR_DUST +
    // the env `near:` key) is gone; the far band is BG_MOTES (z 0.15-0.5,
    // soft, env.dust). `neon` is absent here on purpose —
    // it keeps the per-depth ramp path with the brightened CFG.palette
    // bases; its environment lives in `neonEnv` below.
    worlds: {
      ember: {
        bg0: '#3a1a08', bg1: '#7a3610', hue: 20, vign: '#120400',
        tune: { spawn: 1.10, scale: 1.0, verbs: { charge: 1.3 }, acts: { 0: { verb: 'sunsets' } } },   // b59.38 (player): the accent (the ember seam) is REPLACED by the world's signature — THE SUN SETS. Claim phase 0: the ember Warden (d2) is a 1-phase Warden (depth bands: d1-3 get ONE phase) — a phase-1 claim could never fire in the world it belongs to, so the signature leads from the start (the user's "peppered in" directive; the lunge is a known read, the pool is the new thing)   // R56: frantic pace; R58.8: the embers LUNGE (frantic); R59.21 (N.2 perceived floor): 0.88 → 1.0 — the dart clears half the player's drawn body
        // Ground layers: the tile bake (render.js makeTiles) owns the color —
        // it is baked into the canvas pixels; the table carries layout only.
        ground: [
          { tile: 'emberField', alpha: 0.05, s: 440, z: 1.0, drift: [0, 0], add: true },
          { tile: 'emberCrack', alpha: 0.12, s: 640, z: 1.0, drift: [0, 0], add: true },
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
        tune: { spawn: 0.70, scale: 1.15, verbs: { shock: 1.3, summon: 0.7 }, acts: { 0: { verb: 'stillness' } } },   // b59.38 (player): the accent (the ice ring) is REPLACED by the world's signature — THE STILLNESS, claim 0 (the frost Warden is d3, 1-phase — same reasoning as the ember)   // R56: deliberate freeze; R58.8: cold HEAVY freeze-rings, little spawning
        ground: [
          // R41 FE: the geode pockets are the farthest, biggest layer — the
          // non-repeating anchors that break the lattice's wallpaper grid.
          // 0.05 was invisible on the bright base (ΔL ~+3) — 0.09 reads as
          // wide soft light pools while staying under the lattice (0.105).
          // R59.10 (device): "the lights in the frost level are too bright" —
          // all three layers are `add: true` (additive on the dark base), so
          // their alphas SUM: 0.09+0.20+0.105 = 0.395, vs the abyss at
          // 0.125. Cut the field to the abyss-class budget:
          { tile: 'geode', alpha: 0.05, s: 900, z: 1.0, drift: [0, 0], add: true, noflip: true },  // soft blob field: noflip (mirror-patch class, like farLights)
          // b44 follow-up: the Julia damask was the lockable wallpaper grid
          // (FE + Art Critic) — now aperiodic fern SPRIGS, 900px diverse
          // field (bigger tile so a frame shows at most 1 copy).
          // b59.24 (AC standing directive): the grid's softest floor — a
          // branch-mark contrast bump so the floor carries its own texture
          // (also the first data for FE b59.22 directive 2, low-contrast
          // floors at 1:1). 0.12/0.08 → 0.16/0.10: the additive field sums
          // to 0.31, still under R59.10's 0.395 "lights too bright" ceiling.
          { tile: 'frostFern', alpha: 0.16, s: 900, z: 1.0, drift: [0, 0], add: true },
          { tile: 'iceLattice', alpha: 0.10, s: 560, z: 1.0, drift: [0, 0], add: true },
        ],
        dust: { color: '#cfe8ff', alpha: 0.065 },
        wall: {
          band: [12, 22, 40], bandW: 12, // a ring of ice pillars
          rim: '#cfe8ff', rimA: 0.12, rimW: 2.2, rimSide: 'inner', rimAdd: true,
          // detailA 0.45 → 0.12 (R42 probe flag): the R41 probe's line() bug
          // folded the pillar ticks onto start-point dots, so the wall's true
          // rim+pulse (61.4 ΔL) was never measured — it sat ABOVE frost's
          // pickup (49.9), making the wall the protagonist. Time-scanned
          // decomposition (art-b42 frostwall.mjs): the moving pulse is the
          // big term and IS the living rim (kept at 0.22); softening the
          // pillar ticks to 0.12 puts the max-over-time rim+pulse at 41.7,
          // 8+ under the pickup. The standing "wall stays under the
          // pickup" budget, restored.
          detail: 'pillar', detailRgb: '#e8f6ff', detailA: 0.12, detailW: 2.4, detailGap: 26, detailAdd: true,
          pulse: '#dceeff', pulseA: 0.22,
        },
      },
      abyss: {
        bg0: '#050e10', bg1: '#0e2b30', hue: 190, vign: '#010404',
        tune: { spawn: 0.80, scale: 1.45, acts: { 1: { verb: 'cloak' } } },   // b59.38 (player): the accent (the condensing motes) is REPLACED by the world's signature — THE CLOAK. Claim 1 (not 2): the abyss Warden is d4, a 2-phase Warden (phases 0-1) — a phase-2 claim could never fire in the world it belongs to. b59.114 (audit): the dead `phase: 1.5` accent key is CUT — no pool verb is named `phase` (the A3 phase ghost retired in b59.67), so it was never read (Case V now pins that every accent key names a real pool verb)   // R56: deep-dwellers; R58.8: the deep one SLIPS (A3 phase accent, retired with the ghost); R59.21 (N.2 perceived floor): 1.25 → 1.45 — the angler is a long body, the deep's motes grow with it
        ground: [
          // re-shoot catch: like duneRipples, the flip mirrored the soft
          // blob field between cells (faint but visible density patch) —
          // soft blob fields are the noflip class.
          { tile: 'farLights', alpha: 0.045, s: 900, z: 1.0, drift: [0, 0], add: true, noflip: true },
          // b59.52 (device: "don't flip the background tiles — it creates
          // seams that wouldn't otherwise be there"): a vertically-mirrored
          // cell phase-shifts the two-band pattern (the wobble's sign
          // flips), so the bands jump at the seam between flipped and
          // unflipped cells; the horizontal mirror kinks the band slope.
          // The flip rule (R44) already says noflip for continuous fields.
          { tile: 'strata', alpha: 0.08, s: 400, z: 1.0, drift: [0, 0], add: true, noflip: true },
        ],
        dust: { color: '#6fd8c8', alpha: 0.06 },
        wall: {
          band: [1, 6, 7], bandW: 15, // pressure-dark; light bends around it
          rim: '#4fd2c0', rimA: 0.15, rimW: 2, rimSide: 'outer', rimAdd: true,
          detail: 'farlight', detailRgb: '#3a9a8c', detailA: 0.25, detailW: 7, detailGap: 0, detailAdd: true,
          pulse: '#6fe8d8', pulseA: 0.28,
        },
      },
      // R46 FE gate rework (least fun of the 20; AC 5.5): foggy glow blobs
      // on a brown ground → PAPER AND INK. The campaign's only BRIGHT world:
      // warm cream paper with high-contrast near-black ink objects. The R42
      // form directive in its purest shape — real referents (blots,
      // brushstrokes, a nib, drops) and the campaign's only inverted
      // contrast: dark things on a light ground, legible at a glance.
      inkwell: {
        bg0: '#cfc3a6', bg1: '#e8dfc8', hue: 42, vign: '#544628',
        tune: { spawn: 0.85, scale: 1.15, verbs: { radial: 1.3 }, acts: { 1: { verb: 'bleed' } } },   // b59.38 (player): the accent (the fat blots) is REPLACED by the world's signature — THE BLEED   // R56: heavy blots; R58.8: the nib SPLASHES (radial)
        ground: [
          // oversized like the blots (clears the 1440 roster width): a
          // 700px mottle lattice on BRIGHT paper would be the next
          // lockable period
          { tile: 'paper', alpha: 0.5, s: 1600, z: 1.0, drift: [0, 0], add: false, noflip: true }, // fiber mottle + age stains
          // aperiodic ink blots + dry-brush strokes, margin-contained
          // (no seam crossing). OVERSIZED: 1600 > roster frame (1440) and
          // phone viewport (720) — no horizontal repeat exists in any
          // frame; vflip keeps the rare vertical neighbour mirrored
          // (b46 re-shoot: at 640 the flip hash rolled two adjacent rows
          // on the same flip — a lockable 640px grid).
          { tile: 'inkBlots', alpha: 1.0, s: 1600, z: 1.0, drift: [0, 0], add: false, jit: 24, vflip: true },
        ],
        dust: { color: '#6a5a3a', alpha: 0.10 }, // dust on the page
        wall: {
          band: [30, 22, 12], bandW: 12, // the study's dark frame
          rim: '#2e2a6e', rimA: 0.75, rimW: 1.8, rimSide: 'inner', rimAdd: false,
          detail: 'inkline', detailRgb: '#3c3480', detailA: 0.40, detailW: 1, detailGap: 0, detailAdd: false,
          pulse: '#5a5ab0', pulseA: 0.35,
        },
      },
      // CANDYLAND (R42, probe-verified): a solid OBJECT world — flat-shaded
      // gumdrop mounds + five-pastel jimmies over a fudge floor. WARM PINK
      // base (hue 335): the red-telegraph stress test. The compound rule
      // carries it the ember way (hue-break fails at ~30°, the Warden's
      // white-hot charging body + striped FORM do the rest).
      candy: {
        bg0: '#300b25', bg1: '#7a2a53', hue: 335, vign: '#160511',
        tune: { spawn: 1.25, scale: 1.0, rScale: 1.3, verbs: { radial: 1.6 }, acts: { 1: { verb: 'pinball' } } },   // b59.140 (player: "match hitbox to draw (1:1)" — the candy copy report): rScale — the peppermint's DRAWN disc (1.3×) IS the hitbox; the multiplier moved from render.js into the sim (radius only, HP/speed untouched). The disc visually covered the Simulacrum's echo while the 40px hitbox never reached it — no contact, no Ward pop, "the shield was up the whole time"   // b59.38 (player): the accent (the pinwheel ring) is REPLACED by the world's signature — THE GUMDROP PINBALL   // R56: bouncy; R58.8: the peppermint SPINS (radial pinwheel); R59.21 (N.2 perceived floor): 0.80 → 1.0 — chunkier candy (the R56 "fewer, chunkier" direction), the arrow clears the gummy floor
        ground: [
          // R46 re-shoot: the per-cell FLIP on a tile whose cells are
          // dome-dominated left a lockable tone step at the cell boundary
          // (the 62% line, twice flagged). The bake is torus-continuous
          // (wrapped dome distances), so it belongs to the noflip anchor
          // class — and OVERSIZED (1700 > 1440 roster, > 720 phone): no
          // cell boundary exists in any frame, the 7-dome aperiodic field
          // is the whole ground.
          { tile: 'gumdrops', alpha: 0.62, s: 1700, z: 1.0, drift: [0, 0], add: false, noflip: true }, // source-over mounds (non-repeating anchor)
          // R42 fold (solid, not a glow pool): the fudge braise is a FLAT
          // source-over mottle — chocolate texture, not a braise of light.
          // R44 re-shoot fold: noflip — the flip mirrored the smooth mottle
          // into a visible fold line on each cell seam; mottle layers draw
          // unflipped (the flip only earns its keep on object fields).
          { tile: 'candyFudge', alpha: 0.08, s: 440, z: 1.0, drift: [0, 0], add: false, noflip: true }, // flat fudge mottle
          { tile: 'sprinkles', alpha: 0.25, s: 420, z: 1.0, drift: [0, 0], add: false }, // solid jimmies (the fingerprint) — R56 device: 0.90 was distracting; b59.36 device (candy playtest): STILL too distracting at 0.58 — cut to a whisper of texture, the gumdrops carry the candy
        ],
        dust: { color: '#ffc8e0', alpha: 0.06 },
        wall: {   // the wrapper crimp — deep-berry band, crimped seam ticks, soft pink pulse
          band: [58, 16, 42], bandW: 12,
          rim: '#ff8ac0', rimA: 0.16, rimW: 2, rimSide: 'inner', rimAdd: true,
          detail: 'seam', detailRgb: '#ffc0dc', detailA: 0.28, detailW: 1.2, detailGap: 38, detailAdd: true,
          pulse: '#ffb8d8', pulseA: 0.32,
        },
      },
      // STARLIGHT (R42, probe-verified): the night sky as a cave — crisp flat
      // star polygons + a constellation line-drawing over soft nebula pools.
      // A VISIBLE night (L* 29.2 — dimmer than frost, brighter than abyss).
      starlight: {
        bg0: '#100e2a', bg1: '#3e3a78', hue: 250, vign: '#050412',
        tune: { spawn: 1.00, scale: 1.0, acts: { 1: { verb: 'meteor' } } },   // R56 FE fold: comets: small, fast streaks across the sky; R59.21 (N.2 perceived floor): 0.85 → 1.0 — the comet heads fatten (the player's tail is trimmed to pay for it)
        ground: [
          // R42 fold (solid, not a glow pool): the nebula anchor is a FLAT
          // milky-way band (source-over), visible enough to see (FE cut was
          // "invisible or cut"; richer option kept).
          { tile: 'nebula', alpha: 0.12, s: 900, z: 1.0, drift: [0, 0], add: false }, // flat milky-way band (anchor)
          { tile: 'starField', alpha: 0.75, s: 360, z: 1.0, drift: [0, 0], add: true }, // crisp flat stars (the fingerprint)
          // s 700 → 1150 (R42 fold): at 700 the vertical repeat tiled inside
          // the 800px view and the same polygon visibly repeated — FE.
          { tile: 'constellations', alpha: 0.16, s: 1150, z: 1.0, drift: [0, 0], add: true }, // thin lines + nodes
        ],
        dust: { color: '#c8d4ff', alpha: 0.055 },
        wall: {   // the horizon — deep-indigo band, soft aurora far-light ring
          band: [10, 12, 30], bandW: 14,
          rim: '#8fa8e0', rimA: 0.14, rimW: 2, rimSide: 'inner', rimAdd: true,
          detail: 'farlight', detailRgb: '#5a6ad0', detailA: 0.22, detailW: 7, detailGap: 0, detailAdd: true,
          pulse: '#a8bfff', pulseA: 0.30,
        },
      },
      // CIRCUIT (R42, probe-verified): a macro-scale motherboard — copper
      // Manhattan traces with via pads over soft die-glow pools. Solder-mask
      // green-teal (hue 152: clearly green against abyss's 190, neon's 200).
      circuit: {
        bg0: '#0c211a', bg1: '#2a5a44', hue: 152, vign: '#020806',
        tune: { spawn: 1.15, scale: 0.95, acts: { 1: { verb: 'overclock' } } },   // R56 FE fold: data: more, smaller, faster chips on the trace; R59.21 (N.2 perceived floor): 0.85 → 0.95 — the via darts fatten + grow (still the campaign's trace-scale swarm)
        ground: [
          // R42 fold (solid, not a glow pool): flat die-substrate patches —
          // solder-mask regions, not pools of glow.
          { tile: 'chipGlow', alpha: 0.08, s: 900, z: 1.0, drift: [0, 0], add: false }, // flat die substrate (anchor)
          // R42 fold (FE: "circuit has no big thing — one anchor object
          // fixes the wallpaper"): 2-3 BIG flat components per 900px tile —
          // a chip package, a resistor strip, silkscreen marks.
          { tile: 'chipAnchors', alpha: 0.6, s: 900, z: 1.0, drift: [0, 0], add: false }, // big components (the anchor)
          { tile: 'traces', alpha: 0.85, s: 480, z: 1.0, drift: [0, 0], add: false }, // solid copper (the fingerprint)
        ],
        dust: { color: '#a8e8d8', alpha: 0.06 },
        wall: {   // the chip socket — dark solder-mask band, ring of gold pins, cyan clock pulse
          band: [8, 20, 16], bandW: 13,
          rim: '#d8b45a', rimA: 0.18, rimW: 2, rimSide: 'inner', rimAdd: true,
          detail: 'pillar', detailRgb: '#d8b45a', detailA: 0.28, detailW: 2.2, detailGap: 24, detailAdd: true,
          pulse: '#6fe8c8', pulseA: 0.30,
        },
      },
      // OCEAN (R43): the open water — god-ray shafts from the surface over a
      // sandy floor with coral anchors. The first `tune:` consumer: the school
      // is bigger, slower and FEWER (a fish in the open, not a bug in a cave).
      ocean: {
        bg0: '#04141c', bg1: '#0d4250', hue: 195, vign: '#01080b',
        tune: { spawn: 0.7, scale: 1.45, verbs: { summon: 1.6 }, acts: { 1: { verb: 'ball' } } },   // R43: fewer, bigger, slower; R58.8: the leviathan CALLS THE SHOAL; R59.21 (N.2 perceived floor): 1.40 → 1.45 — the sardines fatten (the fish player trims to pay for it); b59.26 (FE act): THE BALL CLOSES from phase 1; b59.67 (device): redesigned as THE SHARK CIRCLES — the stand-still + large ring tell makes the whole move VISIBLE (a predator that stops, a ring that says where it will be, a lap you can watch), so it earns the early door the well had to take at phase 2
        ground: [
          // 0.16 → 0.20 (R43 FE fold #5): ocean-plain was the murkiest empty
          // world — the shafts carry "open water," so a touch more contrast.
          { tile: 'godRays', alpha: 0.20, s: 900, z: 1.0, drift: [0, 0], add: true },   // light shafts (anchor)
          { tile: 'seaFloor', alpha: 0.34, s: 700, z: 1.0, drift: [0, 0], add: false, noflip: true }, // sand mottle (source-over)
          // 0.8 → 0.55 (b43 self-review): the v1 coral cross-grid outshouted
          // the sardine swarm; the heads are set-dressing, not confetti.
          // FE flag: the kelp strands repeated at the same cell-to-cell
          // positions — the per-cell offset breaks the strand lattice.
          { tile: 'coral', alpha: 0.5, s: 900, z: 1.0, drift: [0, 0], add: false, jit: 20 },        // coral + kelp (fingerprint, tile > view width)
        ],
        dust: { color: '#8fd8e8', alpha: 0.05 },
        wall: {   // the waterline — deep band, bubble rim, light-shaft pulse
          band: [3, 14, 20], bandW: 14,
          rim: '#4ad0e0', rimA: 0.16, rimW: 2, rimSide: 'inner', rimAdd: true,
          detail: 'farlight', detailRgb: '#3aa8c0', detailA: 0.20, detailW: 8, detailGap: 0, detailAdd: true,
          pulse: '#7fe8f0', pulseA: 0.30,
        },
      },
      // GARDEN (R43): a wild meadow — grass mottle under a dirt path, with
      // flowers + blades as the fingerprint. Warm green, clearly a place you
      // could walk through.
      garden: {
        bg0: '#08240e', bg1: '#245a1e', hue: 122, vign: '#020a04',
        // R59.2 (device): "the enemies in undergrowth are tiny" — 0.95
        // read as specks of pollen at phone scale. Up to the frost/inkwell
        // tier: bigger + tougher + slower, balanced by construction.
        tune: { spawn: 1.15, scale: 1.4, acts: { 2: { verb: 'nest' } } },   // b59.38 (player): the accent (the seed pods) is REPLACED by the world's signature — THE NEST, at phase 2 (a shootable object is an escalation)   // R56 FE fold: more quick bugs; R59.2 device: bigger; R59.21 (N.2 perceived floor): 1.2 → 1.4 — the aphids grow real bodies (the ladybug trims a touch to pay for it)
        ground: [
          { tile: 'meadow', alpha: 0.30, s: 800, z: 1.0, drift: [0, 0], add: false, noflip: true }, // grass mottle (anchor)
          { tile: 'dirtPath', alpha: 0.40, s: 900, z: 1.0, drift: [0, 0], add: false },    // dirt mottle (source-over)
          // 0.70 → 0.48 (R43 FE fold #3): the flowers and the aphid swarm sat
          // at the same size/weight, so "what hunts me" competed with "what's a
          // flower." The decoration recedes; the swarm (full weight) leads.
          { tile: 'flowers', alpha: 0.48, s: 460, z: 1.0, drift: [0, 0], add: false },     // flowers + blades (fingerprint)
        ],
        dust: { color: '#b8e890', alpha: 0.055 },
        wall: {   // the garden edge — dark band, leaf rim, growth pulse
          band: [14, 26, 10], bandW: 13,
          rim: '#7ad848', rimA: 0.16, rimW: 2, rimSide: 'inner', rimAdd: true,
          detail: 'seam', detailRgb: '#9fe870', detailA: 0.26, detailW: 1.3, detailGap: 34, detailAdd: true,
          pulse: '#b8f070', pulseA: 0.30,
        },
      },
      // MYTH (R43): a marble temple floor — veined marble under a Greek-key
      // meander with column anchors. Warm stone + gold: classical, sculpted.
      myth: {
        bg0: '#1c1510', bg1: '#4a3a28', hue: 36, vign: '#0a0604',
        tune: { spawn: 0.65, scale: 1.40, verbs: { charge: 1.4, summon: 0.6 }, acts: { 2: { verb: 'gaze' } } },   // b59.38 (player): the accent (the conscripted statues) is REPLACED by the world's signature — THE IDOL'S GAZE, at phase 2 (a root is a control verb, earned)   // R56: statuary; R58.8: the sentinel COMMITS (long lunge), it does not spawn; R59.20's statues twist is UNCLAIMED INVENTORY (b59.38 gave the claim slot to the signature — the twist re-arms if a claim ever returns, b59.114 audit)
        ground: [
          // b43 self-review hierarchy: the MARBLE is the floor (v1 buried it
          // under bright column bars + gold dashed rails); the key is a faint
          // antique hint; the columns are ghosts in the stone.
          { tile: 'marble', alpha: 0.55, s: 800, z: 1.0, drift: [0, 0], add: false },   // marble slab floor (anchor)
          { tile: 'greekeye', alpha: 0.14, s: 700, z: 1.0, drift: [0, 0], add: false },   // Greek-key meander (faint)
          { tile: 'columns', alpha: 0.38, s: 900, z: 1.0, drift: [0, 0], add: false },    // marble columns (ghosts)
        ],
        dust: { color: '#e8d8a8', alpha: 0.05 },
        wall: {   // the temple ring — marble band, gold meander rim, gold pulse
          band: [40, 30, 18], bandW: 14,
          rim: '#e8c868', rimA: 0.20, rimW: 2.5, rimSide: 'inner', rimAdd: true,
          detail: 'pillar', detailRgb: '#e8c868', detailA: 0.30, detailW: 2.2, detailGap: 26, detailAdd: true,
          pulse: '#ffd878', pulseA: 0.32,
        },
      },
      // PANTRY (R43): a picnic table — checkered cloth under a crumb mottle,
      // with plate/utensil anchors. Warm wood: domestic, every-day objects.
      pantry: {
        bg0: '#241408', bg1: '#5e3a1a', hue: 28, vign: '#0c0502',
        tune: { spawn: 0.90, scale: 1.45, acts: { 1: { verb: 'fork' } } },   // b59.85 (device: "I didn't see the attack" — the bubble spawned at the player's muzzle and their own autofire popped it in under a second: the move self-cancelled and never registered; player: "it sounds like a bad move at its core"): THE COOKING is REPLACED by THE FORK — the spoon calls in its cutlery partner (b59.38's signature slot: phase 1, 8.0s, the fight's heartbeat)   // R56 FE fold: the larder: fewer, chunkier, slower; R59.20's scoop twist is UNCLAIMED INVENTORY (b59.38 gave the phase-1 slot to THE FORK — b59.114 audit: the render's ladle branches are dead until a claim returns); R59.21 (N.2 perceived floor): 1.10 → 1.45 — the crumbs are COOKIE CHUNKS now (the ant player trims to pay for it)
        ground: [
          // b43 self-review: the cloth is the SURFACE (v1's 8-cell 0.16/0.5
          // grid read as a giant chessboard); crumbs rise to the mid layer;
          // the plates + real fork/knife are the fingerprint, softened.
          { tile: 'tablecloth', alpha: 0.92, s: 700, z: 1.0, drift: [0, 0], add: false, noflip: true }, // b59.88 (AC #1): the gingham IS the surface (the 0.13 brown smear over brown was the mud field). b59.129 (player, device): the checkerboard must NOT tile-flip — the mirror shuffles the check; the regularity IS the pattern (the R44 exempt class)
          { tile: 'crumbs', alpha: 0.30, s: 500, z: 1.0, drift: [0, 0], add: false, noflip: true }, // b59.88: flour dust + crumb speckle, quiet under the check
          // FE flag: plate clusters + cutlery sat on a lockable 2x3 lattice
          // — the per-cell offset breaks it.
          { tile: 'utensils', alpha: 0.85, s: 800, z: 1.0, drift: [0, 0], add: false, jit: 25 },    // b59.88 (AC #3/#4/#5): plates + cutlery with contact shadows, real presence on the cloth
        ],
        dust: { color: '#e8c890', alpha: 0.05 },
        wall: {   // the table edge — wood band, warm rim, warm pulse
          band: [46, 28, 12], bandW: 14,
          rim: '#d89850', rimA: 0.18, rimW: 2, rimSide: 'inner', rimAdd: true,
          detail: 'seam', detailRgb: '#e8b070', detailA: 0.26, detailW: 1.3, detailGap: 40, detailAdd: true,
          pulse: '#f0c080', pulseA: 0.30,
        },
      },
      // NUMBERS (R44): the blackboard — chalk dust mottle under faint erased
      // equations. Typographic PATTERN world: the swarm is chalk glyphs, the
      // Warden is a giant chalk infinity that loops. Chalk is flat stroke,
      // so the object draw path (fill/stroke, no halo) is its natural home.
      numbers: {
        // b44 player fold: a blackboard is a DARK flat slate with BRIGHT
        // chalk — v1 was a mid-bright green with faint marks, so the board
        // itself disappeared. Now dark slate (abyss-adjacent, the dark end
        // of the band) with the chalk layer pushed to real contrast.
        bg0: '#060d0a', bg1: '#14261e', hue: 155, vign: '#020503',
        tune: { spawn: 1.05, scale: 1.0, rScale: 2.0, verbs: { charge: 1.4 }, acts: { 2: { verb: 'chalk' } } },   // b59.140 (1:1): the oroboros's draw-only ×2 (b59.117, player: "maybe blackboard warden twice as big") moves into the sim — the chalk loops' reach IS the hitbox   // b59.38 (player): the accent (the double lunge) is REPLACED by the world's signature — THE CHALK CIRCLE, at phase 2 (a precise kill-zone is an escalation)   // R56: quick scrawl; R58.8: the chalk STRIKES (precise lunges); R59.21 (N.2 perceived floor): 0.90 → 1.0 — the chalk glyphs clear half the sigma's body
        ground: [
          // b44 re-shoot fold: the board is ONE 2880px tile — bigger than
          // the phone viewport in BOTH directions (1440 was still 2.2
          // copies tall: the frame showed the board + a mirrored copy,
          // same rows visible twice). One continuous board; the 2x chalk
          // upscale is the point (chalk from arm's length is soft).
          { tile: 'chalkDust', alpha: 0.30, s: 2880, z: 1.0, drift: [0, 0], add: false, noflip: true },  // dust grain + eraser scrubs (anchor)
          { tile: 'equations', alpha: 0.34, s: 2880, z: 1.0, drift: [0, 0], add: false, jit: 15, vflip: true }, // written equation rows (fingerprint; vflip: AC b45 — the hash once paired two rows on the same flip, locking the content period)
          // b50 player fold (the flat-board finding): the MID band — the
          // campaign's first midground ground layer (z 0.16, faster than
          // the far board, slower than the entities): the frame of
          // reference the board was missing. Broad formless eraser sweeps,
          // aperiodic + torus-exact; s 2000 = oversized (no in-frame
          // repeat at phone or desktop width).
          { tile: 'chalkSmears', alpha: 0.20, s: 2000, z: 1.0, drift: [0, 0], add: false, noflip: true }, // b59.22: the solid floor is 1:1 (was the numbers' deepest layer at 0.14)
        ],
        dust: { color: '#cfe8d8', alpha: 0.04 },
        wall: {   // the board's wooden frame — dark band, chalk-dust rim, chalk pulse
          band: [8, 18, 14], bandW: 13,
          rim: '#cfe8d8', rimA: 0.16, rimW: 2, rimSide: 'inner', rimAdd: true,
          detail: 'seam', detailRgb: '#b8d8c8', detailA: 0.22, detailW: 1.3, detailGap: 36, detailAdd: true,
          pulse: '#e0f0e0', pulseA: 0.28,
        },
      },
      // DESERT (R44): a dune sea — wind-ripple bands over cracked sand with
      // saguaro anchors. The brightest ground in the campaign: sun-bleached
      // tan, dark beetles, a gold lizard.
      desert: {
        // b44 FE fold #1: the "brightest ground in the campaign" promise
        // never landed — v1 read as dark mud. True sun-bleached tan now.
        // b44 FE re-shoot fold #5 (optional, landed): "tan at dusk" — the
        // base sand was one notch too dark for the "brightest ground in the
        // campaign" promise; true sun-bleached now (the dune arcs carry it).
        bg0: '#5f3d1c', bg1: '#b08a48', hue: 38, vign: '#1a0e04',
        tune: { spawn: 0.60, scale: 0.95, rScale: 2.16, acts: { 1: { verb: 'whip' } } },   // b59.140 (1:1): the scorpion's draw-only ×2.16 (b59.49, player: "should be twice as big") moves into the sim — the whole drawn body IS the hitbox   // b59.38 (player): the accent (the fast sting) is REPLACED by the world's signature — THE TAIL WHIP, from phase 1 (a close-range tax on the world that is ALL open distance)   // R56 FE fold: the open waste: sparse, small, skittish-fast; R59.21 (device: "a tiny dot, <5% of the player's body"): 0.85 → 0.95 — keeps the desert the sparsest world (spawn 0.60) but the beetles are BEETLES now: the peppergrass beetle fattens 0.65 → 1.1r, the ant grows its segments
        ground: [
          // re-shoot catch: the global per-cell FLIP mirrored the broad arcs
          // between cells — a soft-brightness cell patch (visible rectangle
          // in the roster, sub-threshold to the luminance probe). Pre-flip
          // b43 passed with these exact tiles; noflip restores that state
          // (soft pattern layers are the noflip class).
          { tile: 'duneRipples', alpha: 0.38, s: 800, z: 1.0, drift: [0, 0], add: false, noflip: true },  // broad dune arcs (anchor)
          { tile: 'sandCracks', alpha: 0.35, s: 600, z: 1.0, drift: [0, 0], add: false },     // dry-mud cracks (source-over)
          // FE flag: the cactus PAIR mirrored onto the same pair — a mirror
          // can't break a 2-object lattice; the per-cell offset can.
          { tile: 'cacti', alpha: 0.55, s: 900, z: 1.0, drift: [0, 0], add: false, jit: 25, mflip: true }, // saguaros (fingerprint). b59.49 (device: "the cactuses sometimes are upside down"): the arm tips point UP, so a vertical flip / 180° rotation drew them head-down — mflip keeps the horizontal mirror (a mirrored saguaro still reads as a saguaro, and the mirror still breaks the pair lattice) and pins the vertical axis
        ],
        dust: { color: '#e8c890', alpha: 0.05 },
        wall: {   // the dune ridge — sand band, warm rim, heat pulse
          band: [56, 36, 16], bandW: 14,
          rim: '#e8b060', rimA: 0.20, rimW: 2, rimSide: 'inner', rimAdd: true,
          detail: 'seam', detailRgb: '#d8a050', detailA: 0.28, detailW: 1.3, detailGap: 30, detailAdd: true,
          pulse: '#f0c878', pulseA: 0.32,
        },
      },
      // MICROBE (R44): a petri dish from above — the arena circle IS the
      // dish. Agar gel under colony dots + growth rings. Pink bacteria on
      // green agar; the Warden is a violet T4 phage (b59.24: off red, to
      // kill the Garden↔Microbe "red-on-green" first-glance rhyme).
      microbe: {
        bg0: '#0d1a0c', bg1: '#2c4a22', hue: 110, vign: '#040a03',
        tune: { spawn: 1.50, scale: 1.05, verbs: { summon: 1.6 }, acts: { 2: { verb: 'carrier' } } },   // b59.38 (player): the accent (the fission) is REPLACED by the world's signature — THE CARRIER, at phase 2 (a marked cell you must SHOOT is an escalation)   // R56: dense swarm; R58.8: the dish SWARMS (summon accent); R59.21 (N.2 perceived floor): 0.70 → 1.05 — the campaign's most-shrunk world; the rods fatten (0.6 → 0.9r girth) so the swarm is cells, not ink specks (1.05: the vibrio's whip-minimum clears the floor with margin)
        ground: [
          { tile: 'agarBase', alpha: 0.30, s: 700, z: 1.0, drift: [0, 0], add: false, noflip: true }, // agar gel mottle (anchor)
          { tile: 'agarRings', alpha: 0.12, s: 900, z: 1.0, drift: [0, 0], add: false },      // growth rings (faint)
          { tile: 'colonies', alpha: 0.55, s: 800, z: 1.0, drift: [0, 0], add: false },       // colony dot clusters (fingerprint)
        ],
        dust: { color: '#a8d890', alpha: 0.05 },
        wall: {   // the dish rim — b44 FE fold #7: rust-brown → glassy
          // pale blue-white (a petri dish's edge is glass, not dirt)
          band: [24, 32, 30], bandW: 13,
          rim: '#cfe8e0', rimA: 0.20, rimW: 2, rimSide: 'inner', rimAdd: true,
          detail: 'seam', detailRgb: '#d8f0e8', detailA: 0.24, detailW: 1.3, detailGap: 34, detailAdd: true,
          pulse: '#e0f8f0', pulseA: 0.30,
        },
      },
      // SPACE (R44): the asteroid belt — a solar system, not a night sky
      // (starlight is constellations; this is rock and starlight). Star
      // field + nebula haze + one distant banded planet. Second `tune:`
      // consumer: the belt is roomier and the rocks bigger/slower than a
      // cave swarm (the red giant included).
      space: {
        bg0: '#04050e', bg1: '#101632', hue: 232, vign: '#010208',
        tune: { spawn: 0.8, scale: 1.3, rScale: 1.5, acts: { 1: { verb: 'well' } } },   // b59.140 (1:1): the red giant's drawn disc (1.5×) IS the hitbox — the photosphere hugs the disc, the well's pull drags you into a body that now bites at its visible edge   // R44: roomier belt; b59.25 (FE act): THE STAR FALLS — b59.67 (player): the A3 phase accent is RETIRED (player: "remove that, it's not good") and the well drops to phase 1 — at d6-8 (two phases) it is the fight's heartbeat, and its 9s cooldown makes it the signature the highest-cooldown rule protects
        ground: [
          { tile: 'starFieldDeep', alpha: 0.8, s: 700, z: 1.0, drift: [0, 0], add: true },   // stars + dust (anchor, additive)
          { tile: 'nebulaHaze', alpha: 0.18, s: 900, z: 1.0, drift: [0, 0], add: true }, // milky haze (additive)
          { tile: 'farPlanet', alpha: 0.4, s: 1440, z: 1.0, drift: [0, 0], add: false },     // one quiet gas giant (fingerprint; tile > phone viewport width)
        ],
        dust: { color: '#8898c8', alpha: 0.05 },
        wall: {   // the belt's edge — deep-space band, starlight far-light rim
          band: [8, 10, 26], bandW: 13,
          rim: '#98a8e8', rimA: 0.18, rimW: 2, rimSide: 'inner', rimAdd: true,
          detail: 'farlight', detailRgb: '#7888c8', detailA: 0.20, detailW: 8, detailGap: 0, detailAdd: true,
          pulse: '#b8c8f0', pulseA: 0.32,
        },
      },
      // STORM (b45): the Tempest — a bruised slate-VIOLET sky (AC directive:
      // NOT a fourth navy; hue 255 kept at LOW saturation = weather, not
      // amethyst — crystal owns the saturated violet). Pattern-weather:
      // mottle + cumulus + puddles. Third `tune:` consumer: a storm is
      // DENSE and FAST (the opposite knob from ocean/space's roomy).
      storm: {
        bg0: '#120f1a', bg1: '#262036', hue: 255, vign: '#06050a',
        tune: { spawn: 1.0, scale: 1.3, verbs: { charge: 1.6 }, acts: { 2: { verb: 'strike' } } },   // R58.8: the tempest RUSHES (driving charge accent); R59.14 (device): "the enemies seem very small" - 0.9 → 1.1 (bigger + tougher + slower, balanced by construction - the bog's R59.4 precedent); R59.15 (FE after device "too many enemies in level 2"): density 1.2 → 1.0 - the tempest's identity is SPEED + lightning + weather volume, not raw count (1.0 is still among the denser worlds); R59.20 (FE): from phase 2 it CALLS THE WEATHER (the strike — the first verb that rewards position history); R59.21 (N.2 perceived floor): 1.1 → 1.3 — the rain streaks clear half the wisp's drawn body (still thin, still weather — just weather with mass)
        ground: [
          // continuous mottle = the noflip class (the flip would fold a
          // smooth field into seam lines); torus-safe pnoise, no period.
          { tile: 'stormMottle', alpha: 0.22, s: 700, z: 1.0, drift: [0, 0], add: true, noflip: true }, // bruised sky mottle (anchor)
          // 4-5 DIVERSE cumulus per 900px tile, 170px margin, per-cell
          // flip + jitter (the coral recipe): a pair can't mirror onto
          // itself, the offset breaks the strand lattice.
          { tile: 'cumulus', alpha: 0.55, s: 900, z: 1.0, drift: [0, 0], add: false, jit: 25 }, // big cumulus (fingerprint)
          { tile: 'puddles', alpha: 0.4, s: 480, z: 1.0, drift: [0, 0], add: false, jit: 15 }, // rain puddles, bright rim (detail)
        ],
        dust: { color: '#c8d8f0', alpha: 0.04 },
        wall: {   // the storm's edge — dark cloud band, rain far-light rim, lightning pulse
          band: [10, 13, 19], bandW: 14,
          rim: '#8fa8c8', rimA: 0.14, rimW: 2, rimSide: 'outer', rimAdd: true,
          detail: 'farlight', detailRgb: '#5a6a8a', detailA: 0.22, detailW: 7, detailGap: 0, detailAdd: true,
          pulse: '#d8e8ff', pulseA: 0.30,
        },
      },
      // SWAMP (b45): the Bog — the campaign's only glow+object HYBRID: a
      // muddy teal-brown bog (hue 110, clearly not Garden's sunlit green)
      // where the GLOW channel is life (fireflies, glowing pools) and the
      // OBJECT channel is the lily pad — the DOMINANT ground object
      // (AC directive: flat dark circles = a form the batch hasn't had).
      swamp: {
        bg0: '#0e120c', bg1: '#26301f', hue: 110, vign: '#040604',
        tune: { spawn: 0.85, scale: 1.35, rScale: 1.6, verbs: { summon: 1.3 }, acts: { 1: { verb: 'spore' } } },   // b59.140 (player, picked (b): the stork is a thin spindly bird — a disc can't match its head-to-toe extent, so rScale hugs the BODY core (1.6, not the full 2.0): the body hits like your own body, the beak/neck/legs read as safe. Was 2.0 (the b59.124 "twice as big") until the player flagged the spindly case)   // b59.124 (device: "make stork twice as big"): draw-only ×2 — the ×2 moved into the sim (radius only)   // R56: drifting bog; R58.8: the bog BREEDS; R59.4 (device): "the enemies are too small" in the bog — 1.10 → 1.25 (bigger + tougher + slower, balanced by construction); R59.21 (N.2 perceived floor): 1.25 → 1.35 — the spore-moth wings fatten (the firefly's body is a full beetle, the floor rises with it)
        ground: [
          { tile: 'mudBlobs', alpha: 0.30, s: 700, z: 1.0, drift: [0, 0], add: false, noflip: true }, // muddy water mottle (anchor)
          // the pad IS the frame: 7-9 pads per 900 tile, varied size,
          // 150px margin, per-cell flip + jitter (coral recipe).
          // b59.24 (AC standing directive): the grid's other softest floor —
          // a plain olive gradient. The lily-ring bump (0.65 → 0.75) puts
          // the pad rims back on the floor as the texture the gradient was
          // swallowing.
          { tile: 'lilyPads', alpha: 0.75, s: 4200, z: 1.0, drift: [0, 0], add: false, jit: 40 }, // lily pads (fingerprint, dominant; R54: oversize — one cell per frame, the flip-snap fix)
          // the pools whisper, the firefly beat speaks: 2 dark pools with
          // a bright green rim ring, additive glow accent.
          { tile: 'glowPool', alpha: 0.5, s: 900, z: 1.0, drift: [0, 0], add: true, jit: 20 }, // glow pools (detail)
        ],
        dust: { color: '#b8d890', alpha: 0.04 },
        wall: {   // the bank — dark mud band, moss rim, glow pulse
          band: [12, 16, 8], bandW: 14,
          rim: '#90b870', rimA: 0.18, rimW: 2, rimSide: 'inner', rimAdd: true,
          detail: 'seam', detailRgb: '#6a8a50', detailA: 0.30, detailW: 1.2, detailGap: 30, detailAdd: true,
          pulse: '#b8e880', pulseA: 0.26,
        },
      },
      // CRYSTAL (b45): the Geode — the campaign's only violet ground
      // (hue 275, saturated — the AC gave the bruised grey-violet to
      // storm). Pattern-FACETED: quantised flat facets (per-facet VALUE
      // contrast), jagged veins, small geodes. NO regular grid
      // (crystal growth is aperiodic — the R44 trap).
      crystal: {
        bg0: '#100a1c', bg1: '#2a1844', hue: 275, vign: '#050310',
        tune: { spawn: 0.90, scale: 1.18, verbs: { shock: 1.3 }, acts: { 2: { verb: 'aegis' } } },   // R56: resonant; R58.8: the geode RESONATES (shockwave accent); R59.21 (N.2 perceived floor): 1.05 → 1.18 — the shard darts widen (0.35 → 0.5r half-chord) so a needle is a shard, not a hairline
        ground: [
          // pnoise QUANTISED to 4 flat levels = angular facets; aperiodic
          // noise, no lockable period. noflip: a quantised field is the
          // continuous-mottle class (a mirrored facet band folds at seams).
          { tile: 'facetMottle', alpha: 0.5, s: 900, z: 1.0, drift: [0, 0], add: false, noflip: true }, // flat facets (anchor)
          // 4 jagged bright veins per 900 tile, 150px margin, rng layout.
          { tile: 'crystalVeins', alpha: 0.7, s: 900, z: 1.0, drift: [0, 0], add: true, jit: 20 }, // veins (fingerprint)
          { tile: 'geodeDots', alpha: 0.8, s: 480, z: 1.0, drift: [0, 0], add: false, jit: 15 }, // small geodes (detail)
        ],
        dust: { color: '#d0a8f0', alpha: 0.04 },
        wall: {   // the geode rim — dark violet band, amethyst rim, prismatic pulse
          band: [14, 8, 24], bandW: 14,
          rim: '#c090f0', rimA: 0.20, rimW: 2, rimSide: 'inner', rimAdd: true,
          detail: 'seam', detailRgb: '#9060c0', detailA: 0.30, detailW: 1.2, detailGap: 26, detailAdd: true,
          pulse: '#e0c0ff', pulseA: 0.30,
        },
      },
      // MECHA (b45): the Foundry — solid-industrial: steel grey + RUST
      // (AC directive: Circuit's green/gold has never touched rust).
      // Object-scale, not trace-scale: BIG plates (1-2 per 900px tile —
      // the marble-slab class, regularity IS the subject), flanged pipes,
      // oil stains. The only boxy Warden in the campaign.
      mecha: {
        bg0: '#141210', bg1: '#2e2822', hue: 35, vign: '#070505',
        tune: { spawn: 0.75, scale: 1.30, rScale: 1.15, verbs: { shock: 1.6 }, acts: { 1: { verb: 'stomp' } } },   // b59.140 (1:1): the pillar machine's +15% (R46 AC) moves into the sim — the drawn press IS the hitbox   // R56: deliberate; R58.8: the foundry SLAMS (shockwave press); b59.27 (FE act): THE FOUNDRY SLAMS from phase 1 — the tell (the ghost line) and the aftermath (the burning crack, the hiss) are all VISIBLE, and "the line stays" stacks on three learned grammars (aim-lock, line-avoidance, contact): self-teaching in one watch, the ball's phase-1 standard
        ground: [
          // BIG plates: 2-3px seams + rivets, the seam layout mirrors per
          // cell (flip) so no two neighbours match. Full-tile opaque: no
          // jitter (a shift band would show on a continuous surface).
          { tile: 'plateGrid', alpha: 0.85, s: 900, z: 1.0, drift: [0, 0], add: false }, // foundry plates (anchor)
          // 1 horizontal + 1 vertical pipe per 900 tile, flange rings at
          // regular spacing (natural-repetition class), 170px margin.
          { tile: 'pipes', alpha: 0.7, s: 900, z: 1.0, drift: [0, 0], add: false, jit: 18 }, // flanged pipes (fingerprint)
          // source-over dark stains = the inkwell-wash class (passed at
          // 640px with noflip); rust streaks in the tile.
          { tile: 'oilStains', alpha: 0.45, s: 640, z: 1.0, drift: [0, 0], add: false, noflip: true }, // oil + rust (detail)
        ],
        dust: { color: '#e8c890', alpha: 0.04 },
        wall: {   // the foundry wall — dark steel band, rivet seams, amber warning pulse
          band: [18, 15, 12], bandW: 16,
          rim: '#8a7050', rimA: 0.20, rimW: 2.4, rimSide: 'inner', rimAdd: false,
          detail: 'pillar', detailRgb: '#6a5a44', detailA: 0.40, detailW: 2.4, detailGap: 30, detailAdd: false,
          pulse: '#e8a848', pulseA: 0.32,
        },
      },
    },
    // The Neon Cave (reference): same visibility pass, NO shape change.
    // Base comes from CFG.palette (brightened; the per-depth ramp stands).
    neonEnv: {
      // b59.38 (player): neon was the only world without a Warden act. THE BODY
      // UNRAVELS — claim 0: the neon Warden (d1) is a 1-phase Warden, so the
      // signature leads from the start (same reasoning as the ember's).
      tune: { acts: { 0: { verb: 'unravel' } } },
      vign: '#03040c',
      ground: [
        // R47 PLAYER CALL (device): "make the fractal lines thicker, still a bit
        // hard to see" — line brightness up (the bakes got wider too, render.js).
        // R48 PLAYER CALL (device): "zoom in a bit" — +25% draw size. fracA at
        // 560 is a 1.09x upscale of its 512 bake (sub-10%, invisible); fracB
        // stays a downscale of 1024. (Baking fracA at 1024 was considered and
        // rejected: 4x the first-draw cost on the world every run starts in.)
        // b59.29 (player device call): "make the 2nd fractal layer further
        // away in parallax, and make both less transparent." b59.30 (player
        // device call — correction): the WRONG layer was pushed back. The
        // BOLD fractal (fracB, the more opaque one) is the solid 1:1 floor —
        // it goes BACK to z=1.0, the close reference the eye measures its
        // own speed against (R59.8). The FAINTER fractal (fracA, the fine
        // dense pattern) is the one that sits FURTHER: z=0.6, scrolling at
        // 60% of world speed — a slower, deeper wall behind the floor
        // (parallax only SLOWS layers, R59.7 — 0.6 is below the world and
        // above the far dust band's 0.15-0.5: floor > far-fractal > dust).
        // Both come up less transparent (alpha) so the cave walls read on
        // device, incl. the faint far layer (0.11 -> 0.22). drift stays
        // [0,0] on both — camera-driven only, no autonomous slide (b59.27).
        { tile: 'fracA', alpha: 0.22, s: 560, z: 0.6, drift: [0, 0], add: true },   // b59.27 (player: "the close fractal looks like the parallax is sped up"): the [5, 3.2] drift was a z=0.06 far-haze leftover — b59.22 moved the layer to floor speed but kept the drift, so the pattern slid ~6px/s over the fixed floor, faking a closer layer. Floor-drift class now: the cave still breathes, it doesn't slide. b59.29/30: alpha 0.11 -> 0.22 (less transparent) and the FAINTER fractal is the far one (z 1.0 -> 0.6).
        { tile: 'fracB', alpha: 0.40, s: 950, z: 1.0, drift: [0, 0], add: true },   // b59.30 (player): the BOLD fractal is back at z=1.0 — the solid 1:1 floor reference (b59.29 had pushed the wrong layer). Less transparent (0.30 -> 0.40, b59.29).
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
    maxConcurrent: 50,  // b59.36 (player, device): "should be a maximum number of enemies loaded at once — 50?" (was 120: a headroom cap that the interval floor never reached, measured 45-58 — the hard 50 is the device's ask)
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
  //   siege: ONE short RATE WALL at `siegeAt` of the window (b59.128,
  //          player: a flat 4-6 batch was invisible against a deep field) —
  //          for `siegeDur` s the spawn rate runs at `siegeBoost`× and every
  //          new creature is one tanky kind: the single visible "wall you
  //          break" that makes the arc legible. No repeats.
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
    // b59.128 (player): the siege is a SHORT RATE WALL, not a one-frame
    // batch — for `siegeDur` s the rate runs at `siegeBoost`× and every new
    // creature is one tanky kind. Early depths: the wall pours in 2× faster.
    // Deep: the interval is already at the 0.25s floor, so the wall is "the
    // cap's budget filled with one kind" — self-capped by maxConcurrent.
    siegeBoost: 2,
    siegeDur: 6,
    holdMul: 1.1,
  },

  creatures: {
    // b59.56 (player: "let's aim for 50 max on those" — the swarm's ceiling,
    // the d20 husk, was 86.4: under the Warden's drop (104) but ABOVE its
    // own body (57.6) late in the run). Bases rescaled ~0.58×, relative
    // shape kept (husk > mote > dart ≈ spitter): the d20 husk now tops out
    // at 48 ≈ 50, and the Warden's body (12 → 57.6) is the heaviest swarm-
    // adjacent number at EVERY depth again.
    mote:    { hp: 16,  speed: 94,  dmg: 8,   radius: 12, xp: 1,  color: '#5fd7ff', weight: 11 },
    dart:    { hp: 9,   speed: 172, dmg: 4.5, radius: 12, xp: 1,  color: '#8dff9a', weight: 9,  unlock: 40 }, // R59.4: 9 → 12 — the global enemy-size floor (16px diameter at the 0.70 microbe scale) forced the smallest body up; the dart stays the smallest AND fastest
    husk:    { hp: 85,  speed: 55,  dmg: 10, radius: 20, xp: 4,  color: '#b48bff', weight: 6,  unlock: 90 },
    // b59.23: keeps its range and attacks ACROSS it — the windup (mouth-glow
    // tell) ends in an overshoot LUNGE, not a shot. The contact-only rule
    // (projectiles are the Warden's) stands. (QA N1: the old `ranged` flag
    // was dead — no consumer; the comment carries the meaning now.)
    spitter: { hp: 32,  speed: 88,  dmg: 4.5, radius: 14, xp: 3,  color: '#ff6ad5', weight: 7,  unlock: 140 }, // b59.56: 8 → 4.5 with the rest of the swarm (d20 touch 38.4 → 21.6)
    warden:  { hp: 5000, speed: 120, dmg: 12, radius: 40, xp: 40, color: '#ff5252', boss: true }, // hp is a makeEnemy placeholder — spawnWarden overrides it with wardenHp(depth) (the table in the warden block below). b59.36 (player, device: "wardens don't feel like a threat"): 22 → 26 — a hit must COST. b59.55 (player: "max dmg warden depth 20 most powerful hits are around 100hp"): 26 → 12 — with the 0.2 damage step (d20 = 4.8×), a plain touch is 57.6 and the heaviest verb (the drop, ×1.8) is 103.7: the d20 Warden's peak hit costs about a bare pool, and its body is a real hit, not a mine. The shockwave's base (b59.68: 14 × 4.8 = 67.2 at d20) sits under the drop's peak — the ring is a threat, not a killer
  },

  warden: {
    hpGrowth: 1.2,       // b59.141 (player, on the pre-b59.136 run: an optimized build's Warden-DPS grows ~×1.4/depth mid-to-late vs the ×1.15 continuation, so d11+ read as one-shots — the fight shrank ~20%/depth. ×1.15 → ×1.2 closes half the gap without touching the d8 anchor; from d8 243k: d14 562k→726k, d15 646k→871k, d17 855k→1.25M, d20 1.30M→2.17M.   // b59.67 (player: "let's make the 1.5 to 1.1"); b59.137 (player, device: "I just beat the depth 14 in about 1 second so maybe slightly boost the scaling too" — on the OLD build, whose d14 was 287k): the continuation runs below the build's DPS growth, so fight time kept shrinking with depth (the b59.123 committee estimate: ~×1.2/depth; the b59.134 companions — the friend's own 2.75× guns + the moon ring — push it faster still). ×1.1 → ×1.15: d14 574k → 749k, d15 631k → 851k (the finale gate), d20 1.02M → 1.73M. The d7/d8 anchors stand (b59.136). "d5+ continuation factor for
                         // wardenHp (director.js): depths 1-4 run the explicit table below, depth 5+
                         // continues ×1.1 from the d4 value. The old ×1.5 kept the late fight a
                         // constant-size event against multiplicative builds; the player wants the
                         // late Wardens to fall as their build outgrows them (b59.74, after the
                          // ×2/3 drop: d20 ≈ 104k).
    // b59.41 (device: "Wardens 2, 3 and 4 die too quickly"): the early
    // fights are FLAT against a multiplicative build - by depth 4 the
    // player's damage has grown ~4x but the Warden's hp only 3.4x, so the
    // gate stops being an event. Depth 1-4 now run an explicit table
    // (d1 unchanged: the FE b59.15 first gate stays the learnable one),
    // and depth 5+ continues the x1.1 growth from the d4 value (b59.67,
    // was x1.5) - the whole curve rises, the late game doesn't dip.
    // b59.74 (player: "reduce warden health at all depths by one third"):
    // the WHOLE curve drops a clean ×2/3 (the last entry rounds 22666.67 →
    // 22667, off an exact third by 1/3 of an HP point). d5+ keeps the ×1.1
    // continuation from the new d4 value, so every depth lands at 2/3 of
    // its b59.67 value (d20: 156k → ~104k).
    hpEarly: [5000, 10000, 32000, 68000, 93750, 112500, 180000, 243000], // b59.116 (player: "the wardens feel a bit too easy — 3rd: double, 4th: 4x, 5th: 8x?") — the committee's call after the discussion: the staircase steepens where the melt was visible (d3 ×2, d4 ×3, d5 ×5 vs the b59.41 table — the player's 4×/8× softened at the top), d1-2 untouched (the learnable gate, the b59.15 contract); b59.123 (player, device: "4 and 5 a bit too long, 6 even more, 7 and 8 2× too long"): the b59.116 ×1.5 top (d6 187.5k / d7 281k / d8 422k) outpaced the player's DPS growth (~×1.2/depth), so FIGHT TIME grew ~×1.25/depth and the d8 fight ran ~2× the d5 — exactly the device read. The top is flattened to ×1.2/depth (d6 150k / d7 180k / d8 216k): fight time goes flat instead of climbing, and "each Warden is meatier" now rides speed/damage/phases/verbs instead of a longer HP slog. b59.131 (player, device: "wardens at depth 5 and after still maybe 25% too much health"): d5+ drops a clean ×0.75 (d5 125k→93.75k / d6 150k→112.5k / d7 180k→135k / d8 216k→162k) — the ×1.1 continuation re-anchors off the new d8 automatically. Steps: 2×, 3.2×, 2.1×, 1.38×, 1.2×, 1.2×, 1.2×, then the ×1.1 continuation. b59.136 (player, device: "Wardens beyond 6 feel too easy? 8 was way to easy (like maybe needs 2x at least)"): the b59.131 ×0.75 cut overshot the top — d1-d6 stand (no complaint there), the climb restarts where the melt returned: d7 ×1.6 (135k→180k), d8 EXACTLY 2× (162k→324k — the player's own number). The ×1.1 continuation re-anchors off the new d8 (d9 356.4k, d10 392k, … d20 ≈ 1.0M). Steps: 2×, 3.2×, 2.1×, 1.38×, 1.2×, 1.6×, 1.8×, then ×1.1. b59.137: the continuation steepens ×1.1 → ×1.15 (the d14 one-shot device read). b59.138 (player, device: "d8 warden has way too much health, the 2x is way overboard"): the player PLAYED the 324k — 2× was their lower-bound guess, and the real feel landed between 162k (too easy) and 324k (too much); d8 settles at 1.5× (162k→243k), d7 stands (180k, unflagged), and the ×1.15 continuation re-anchors off the new d8 (d9 279k / d10 321k / d14 562k / d15 646k / d20 ≈ 1.30M). Steps: 2×, 3.2×, 2.1×, 1.38×, 1.2×, 1.6×, 1.35×, then ×1.15.
    // b59.116 (player: "wardens feel a bit too easy"): THE ENRAGE — a fight
    // that drags past `at` seconds means the player is winning ON TIME; the
    // Warden stops holding back: the inter-verb rest tightens (restMul ×
    // the phase tempo) and — b59.123 (player: "the wardens attack should
    // increase by the same amount to mirror the players attack being
    // increased") — its damage CLIMBS on the breakdown's own curve (the
    // flat dmgMul step is RETIRED): a dragging fight is a mutual deathmatch,
    // both sides escalating on the same number. e.enrageMul carries the
    // current multiplier through the phase-tier rescale and to the
    // shockwave ring, exactly as the old flat step did. `at` 80 → 70
    // (b59.123, player). The ticking clock that keeps a tanky bar from
    // being an unkillable wall — the pressure/release beat the FE wants
    // instead of "a new HP bar". A d1 fight (5k hp) never reaches it; the
    // trigger is self-limiting.
    // b59.124 (player, device: "I saw it going white out i didnt really
    // notice what the effect was doing"): the white-out must DO something
    // the instant it fires. b59.123's mutual ramp starts at ×1.0 on the
    // mark and creeps +15%/10s — imperceptible hit-to-hit, so the cue
    // fired with no bite. THE TEMPO SURGE: on the mark the Warden also
    // chases ×1.15 (speedMul) and the inter-verb rest tightens ×0.45
    // (was 0.7) — "it goes all-in RIGHT NOW" is visible on frame one
    // (faster hunt, more attacks), and the mutual damage ramp rides
    // underneath as the slow burn. The damage mirror is untouched.
    enrage: { at: 70, restMul: 0.45, speedMul: 1.15, breakPer10: 0.15, breakCap: 2.5 },
    // b59.117 (FE act on b59.116): THE BREAKDOWN — the enrage's "ticking
    // clock" claim was mechanically unsupported: it made the Warden MEANER
    // but never more KILLABLE, so a dragging fight was a longer, meaner
    // fight with no convergence (a death sentence, not a fail-safe). Past
    // the mark the Warden now takes growing damage — breakPer10 per 10s
    // over the mark, capped at breakCap — "it's breaking down, not just
    // getting angrier." Every dragging fight converges; a pure kiter still
    // faces the meaner Warden (the 70s clock keeps its anti-kite job), and
    // the white-hot body reads as angry AND cracking. b59.123: the mirror
    // makes it MUTUAL — the same curve scales the damage the Warden DEALS
    // (entities.js updateWarden), so the breakdown is the fight going all-
    // in on both sides, not just the player's side melting.
    // b59.36 (player, device: "wardens don't feel like a threat — very easy
    // to dodge"): the read window tightens and the arrival is faster. The
    // fairness contract holds — the tell is still visible from frame one and
    // a reader clears the line (0.55s × player 290 = 159px of crossing vs a
    // 46px-wide line). The theme acts keep their own tuned tells (world-
    // true, device-verified).
    tellFloor: 0.35,      // b59.114 (audit, FE): THE FRAME-1 TELL FLOOR — a hazard telegraph's primary boundary must be legible from windup frame one at ≥ this alpha (phone scale). The strike band (b59.112) and the shockwave rim (b59.114) both read this one value (render.js); Case V pins it
    chargeTelegraph: 0.55, // was 0.7 (hardcoded in entities.js): the read window
    chargeSpeed: 560,      // was 520: the arrival is faster, the line is shorter
    radialShots: 18,
    summon: 6,
    summonAtPlayer: 0.15, // b57 device: was 0.3 — ~2 of 6 dropped at 90-190px, an unfair ambush. Now ~half of summons drop ONE, at a reactable 240-340px (see entities.js)
    // b59.84 (player: "some abilities scale with phase — the summon does motes phase 0 but could do different enemies at different levels; the radial could do multiple rings at timed intervals, rotate them, further range at higher levels"): the base verbs' PHASE SCALING — the third dimension of the verb table (the dial = WHEN, the weight = HOW OFTEN, these = HOW HARD).
    summonPhaseKinds: ['mote', 'spitter', 'husk'], // the summon's CALL CONVERTS by the Warden's HP phase: 0 → 6 motes (the swarm), 1 → 6 spitters (the shooters), 2+ → 6 husks (the slow heavy guard). One kind per batch — the call's own silhouette changes (motes → pink spitters → big slow husks). Fallback: a kind not yet unlocked by run-time (husk 90s / spitter 140s — the ambient table) falls back to motes, so no silhouette appears that ambient spawning hasn't introduced. the unclaimed twists (statues, bloom) would override this base call if re-claimed (b59.114 audit: zero twist claims exist today); the 15% near-player drop converts too (a spitter landing close is at its weakest — it needs distance).
    radialRingsPerPhase: 1,   // the radial is a VOLLEY: rings = 1 + phase (1→4). Phase 0 = the old single 18-shot burst, byte-identical
    radialRingGap: 1.0,       // the player's call (was 0.25): a BEAT between rings — the volley is a rhythm you move through, not a denser pop. At phase 3 the volley spans 3s ≈ the 3.5s cooldown: a desperate Warden is always mid-volley
    radialLifePerPhase: 0.4,  // life 3.2 → 4.4 across the phases (range 480 → 660px): a desperate Warden's volley reaches across the room
    // (R48: blindSummon removed with the blind Warden — there is no dim.)
    // Archetype verbs: each depth band adds ONE verb to the shared pool (A1 d1-3 /
    // A2 d4-6 / A3 d7+, assigned in spawnWarden) so a repeat Warden is not "the
    // same three moves with a new HP bar" (FE variety directive). Same red silhouette.
    shockwave: { radius: 300, speed: 230, telegraph: 0.55, dmg: 14 }, // b59.80: GATED BY ITS OWN DIAL (acts.shock.minPhase 3 = the 4th phase — d10+ only, at 1/4 HP; entities.js wardenVerbPool) — was A2+ (d4+) when the d4 circuit report showed it leading a mid-tier fight; b59.79's "last band, 3+ bands" gate is replaced by the single number. The "don't be HERE" sweep; dmg is BASE, × depthScale.dmg at fire. b59.36 (device): telegraph 0.7 → 0.55, dmg 16 → 20. b59.68 (device): dmg 20 → 14 (one clean 0.7× — 1.17× a body touch; d20 96 → 67.2). b59.69 (device: "half the original speed but scale it up so it always reached the edge of the area no matter where it starts so you must dash over it eventually"): speed 350 → 230 (HALF the original 460) and the sweep is sized to the FAR RIM — `radius` (300) is now only the no-arena fallback; in the arena max = dist(origin→centre) + arena.r (entities.js, game.js). The ring (230) is SLOWER than the walk (290): you run, the room ends, the wall pushes you into the line — dashing over it is the answer, eventually. The full sweep is the telegraph (render.js). (b59.78: the stomp's delivery ring is gone — the red wave is this verb's alone.)
    // R59.19 (player directive: "wardens should feel different at different
    // themes and depth levels (getting harder); different phases depending on
    // health left; late wardens have more phases to pick from and are more
    // powerful"): the PHASE SPINE. Each Warden's fight is split into HP
    // bands — the deeper you go, the MORE bands (more patterns to read) — and
    // dropping into a band steps the fight up: the tempo tightens (tempo
    // multiplies the between-verb intervals), the stats rise off the BASE
    // (never off a shifted stat), and it takes a breath (restT — the
    // pressure/release hinge). Phase 0's row is 1.0 everywhere, so a
    // 1-phase Warden (d1-3, the learnable first gate — FE b59.15) plays
    // byte-identical to pre-b59.19. For a 4-phase Warden the band
    // thresholds are 3/4, 2/4, 1/4 — EXACTLY the existing 75/50/25 beat
    // marks, so the cosmetic beat and the shift land together.
    phases: {
      count: [[1, 1], [6, 2], [9, 3], [1e9, 4]], // depth → number of HP phases — b59.42 (player: "let's have the wardens be phase 0 and 1 starting at the 2nd warden"): d1 stays the pure learnable gate (the b59.15 contract), every fight from the 2nd Warden on crosses a threshold (50%) and EARNS the world signature + the phase-1 room-verbs
      // rest = the shift breath (FE b59.19: tapered — a full 0.9s free
      // window right before the desperate phase would undercut "no mercy
      // left"; the exhale stays, the finale lands hot).
      // b59.55 (player: "phase should give better moves not increased dmg"):
      // every tier's dmg is ×1 — the shift steps the fight up with TEMPO
      // (the clock tightens), SPEED (it moves faster), and the VERBS it
      // unlocks (the minPhase gates), never with raw damage.
      tiers: [
        { tempo: 1.00, dmg: 1.00, speed: 1.00, rest: 0.0 },  // phase 0 — full-HP baseline
        { tempo: 0.85, dmg: 1.00, speed: 1.05, rest: 0.9 },  // phase 1 — it commits
        { tempo: 0.72, dmg: 1.00, speed: 1.08, rest: 0.75 }, // phase 2 — it hunts
        { tempo: 0.58, dmg: 1.00, speed: 1.12, rest: 0.6 },  // phase 3 — it is desperate
      ],
    },
    // b59.37 (player: "tune the time between attacks and the cooldowns for
    // the different attack types to tune the difficulty"): the two rhythm
    // dials. `rest` is the chase interval between verbs (× phase tempo —
    // the phase spine still tightens the fight as the Warden shifts); the
    // scattered 1.4/1.6/1.8/2.0 taste ranges were unified into this one
    // knob. `cooldowns` is the wall-clock seconds a verb sits OUT of the
    // pool after it fires — the Warden cannot repeat itself, and the big
    // moving zones sit out the longest. Together they are the pressure
    // dial: shorter rest = a tighter fight, longer cooldowns = more
    // variety between hits.
    // b59.41 (device: "less time between attacks, not affecting individual
    // ability cooldowns"): the chase interval between verbs drops ~30% —
    // the verbs sit out their OWN cooldowns unchanged (sweep 6s, field 7s,
    // signatures 8-10s), but the gaps between them are shorter, so the
    // fight presses harder without changing any single move's cadence.
    rest: { min: 1.1, max: 1.9 },
    stunImmunity: 5, // b59.162 (player: "can't be stunned more than once every 5 seconds"): the Warden's anti-stun passive — the crit-stun apex (game.js) lands at most once per window; e.stunCdT ticks in entities.updateEnemy
    cooldowns: {
      charge: 2.5, radial: 3.5, shock: 4.5, summon: 4.5, // b59.67: the A3 phase ghost is retired (player: "remove that, it's not good") — its 3.5s cooldown goes with it
      sweep: 6.0, field: 7.0, echo: 5.0,
      // b59.41 (device: the kiting-range complaint) — the room-verbs:
      // seam 6.5 / pursuit 5.5 (b59.82: the heart is cut). They land on you from anywhere
      // in the arena, so their cooldowns sit with the base zones, under the
      // world signatures (8-10s still outrank them).
      seam: 6.5, pursuit: 5.5, // b59.82: the heart (7.5s) is CUT — it was a second "ring crosses the room" beside the shockwave
      // b59.38 (player): the signature-lead system - the Warden leads with
      // the highest-cooldown move it's allowed in that phase, and runs the
      // weighted pool until it's back. Strong moves are balanced by LONGER
      // cooldowns, not rarity: the world signatures (8-10s) always outrank
      // the base zones (5-7s), so every world's big move is its heartbeat
      // (neon, signatureless, hearts on the field at 7s).
      strike: 9.0, well: 9.0, ball: 8.0, stomp: 8.0,
      meteor: 8.0, overclock: 8.0, spore: 8.0, aegis: 8.0,
      unravel: 8.0, sunsets: 8.0, stillness: 10.0, cloak: 10.0,
      bleed: 8.0, pinball: 8.0, nest: 9.0, gaze: 10.0,
      fork: 8.0, chalk: 9.0, whip: 8.0, carrier: 10.0,
    },
    // R59.20 (FE theme acts): the mechanics of the per-world ACTS. A world
    // CLAIMS an act in its tune (`acts: { <minPhase>: { verb, twist? } }`);
    // this table is what the act DOES. Named verbs join the roll's weighted
    // pool at their phase (weight); twists modify a shared verb in place.
    acts: {
      strike: { weight: 0.22, windup: 0.8, width: 46, dmgMul: 1.5 }, // storm: the Tempest CALLS THE WEATHER — a channel through your LAST position; cross it in the 0.8s or eat it (dmg rides the Warden's tier)
      statues: { n: 2, scale: 2.2, speedMul: 1 / 3, hpMul: 1.6, dmgMul: 1.2 }, // myth: the temple CONSCRIPTS ITS OWN STATUES — two GIANT slow sentinels (husk 20 → 44: a full size class above the world's own 1.4-scaled husks at 28, a step under the Warden's 56) instead of the mote ring
      scoop: { telegraph: 1.0, speedMul: 0.65, radiusMul: 1.35 }, // pantry: the Spoon SCOOPS — same lunge, longer windup, slower sweep, wider ladle
      well: { weight: 0.30, swell: 0.9, hold: 2.5, collapse: 0.9, radius: 460, force: 200, moteForce: 210 }, // b59.139 (device: "it should cover full arena ... I stood still and it did nothing"): the radius is now the NO-ARENA fallback — in the fight the reach is 2× the arena radius (rim-to-rim from wherever the star is) and the falloff flattens to 40% at the far rim, in both pull sites (game.js player / entities.js mote). b59.166: the Warden's own shots are OUT (projForce retired) — the well must not drag its caster's attacks into itself. b59.139 (device: "just not start the moves cooldown till it stops"): the 9s cooldown (below) arms when the collapse ENDS, not at the cast — the fork's despawn-arming grammar. space: the red giant THE STAR FALLS (b59.25, FE act) — it doesn't lunge, it COLLAPSES: swell (0.9s tell — the star grows a visible step, red-shifts, and PLAYS its voice) → hold (2.5s — the room leans: player drift at the near side = force px/s, 69% of the player's 290 (b59.67, player: "a bit stronger, not enough to completely prevent movement") — standing still now drags, holding the stick directly away still ALWAYS wins) → collapse (0.9s implosion, the snap-back breath). b59.67: INWARD RIPPLES (render) carry the pull — rings born at this radius, pulled into the star. The well never damages — the ROOM does (drift into the star, a charge line, the swarm). Motey witnesses drift at moteForce (their damping caps the terminal lean), stray shots bend at projForce. Dashing puts you outside the current — the counter.
      ball: { weight: 0.30, stand: 0.9, swim: 1.0, ringR: 260 }, // ocean: the Great White THE SHARK CIRCLES (b59.67, device redesign of THE BALL CLOSES: "I like the swim move, it's just poorly telegraphed... before the move the shark stands still and then a large red ring appears around the point where the player currently is, after some time the shark will do the quick swim following this path (damaging if contacts). Then remove the other part of the attack" + "stay perfectly in the middle and you'll also be ok"). The sardine wall and the 1.2× compression are GONE — the shark's BODY is the whole threat (standard Warden contact on the normal pass: the 0.6s cadence, i-frames, dash exemption). The tell is two beats: the shark STANDS STILL (stand — a predator sizing you up, the telegraph voice) while a LARGE red ring fades in at ringR around the locked centre (render.js — the ring IS the lap line, where the body will be); then the QUICK SWIM (swim — the shark eases onto the ring and takes ~a lap around it). The centre locks ONCE at the tell (where the player was) and never re-centers — a ring that follows is a gotcha. The answers, both clean: stand in the MIDDLE (the lap is ringR out — 260 − 40 warden body − 12 player ≈ 208px of air, config-asserted in Case S) or swim OUT past the ring; the ring's line is where it bites.
      stomp: { weight: 0.30, lift: 0.9, land: 0.9, life: 8, cool: 0.9, band: 46, maxLive: 2, minAngle: 0.6, saws: { count: 3, interval: 0.55, speed: 340, r: 46, dmgMul: 0.8, trips: 6 } }, // b59.179 (device: "should be HUGE circular saw blades, not little spiky balls. Rather than one line ... an L shape (double the length in total) ... go up and down it 3 times before disappearing (the warden continues attacking while it's running)"): r 34 → 46 — the blade is now BIGGER than the Warden's own 40, and it's drawn as a real toothed circular-saw disc (render.js), the tooth corners AT r so the 1:1 bite holds. The rail is the L: the crack is two legs from the stomp point (each leg 2× spawnRadius, rim-clipped — the longest rail the circular room allows), and each saw rides the L path (corner → end A → back through the corner → end B) for trips = 6 one-way passes = 3 full up-and-downs, then despawns on its own clock — the ride OUTLIVES the crack's heat (the crack lingers as the dim rail while the teeth run; an early seal from the maxLive cap still kills them — the floor was re-poured). The Warden was never locked (stompLand → chase), so it attacks on while the saws run — the ride is a floor field, not a verb. b59.139 (device: "the buzz saws are still way too small, make them close to the size of the warden"): r 28 → 34 — 85% of the Warden's own 40. Draw AND hit read this one number (render.js arc + game.js contact), so the 1:1 rule holds; the teeth and the bite grow together // mecha: the Foundry SLAMS — b59.112 (device: "the buzz saws … too fast and small, should be big slow movers"): speed 900→340, r 15→28 — a heavy gearhead that crosses the floor in ~2s: readable, dodgeable, and it READS as a hazard (b59.27, FE act; b59.78 rework, device) — the delivery ring is GONE: it wore the shock verb's red identity (a high-level move, minus its telegraph), so the red wave is the shock verb's alone. The CRACK is the VERB: a jagged tear at the locked stomp point that STAYS ~2 verb cycles (life) as INERT spectacle + rail — the line itself deals NO damage (b59.78: burn:false; the ember seam, the default crack, keeps the burn) — then cools and seals. The FOUNDRY PLACES three saws (saws) on the line from its own landing point: one per interval (the stagger reads as placement), each riding the visible line (arena-clamped) back and forth until the crack cools, 0.8× the boss's contact number at placement (dmgMul × e.dmg), one bite per crossing (the i-frames are the cadence). Fairness invariant: a player who sees the ghost line on the first frame of the windup is fully clear before impact — lift × player speed (0.9 × 290 = 261px) ≥ 4 × band (184), config-asserted in Case S. The stomp point locks at windup START on the player's position (the aim-lock grammar), the ring expands from behind a player who stepped off the line — one movement answers both beats. The Warden re-stomps with two learned rules: a new crack's angle differs from every live crack by ≥ minAngle (no two live cracks run parallel — the floor reads as damage, never a grid), and weight × life math caps maxLive hot cracks (a third stomp seals the oldest early — asserted, not hoped). The Warden is immune to its own crack and crosses it free (it's a floor that bites the player, the fantasy: the floor answers to the Foundry).
      // b59.28 (FE theme-act completion, 13 worlds): the campaign's remaining
      // Warden acts. The same two shapes — a NEW verb (its own state, joins
      // the roll at its phase) or a TWIST on a shared verb (a modifier
      // inside that verb's state) — with the same fairness grammar: the
      // tell is visible from frame one, and a player who READS the tell
      // has a clean answer (cross, leave, kite, or shoot).
      // --- twists on shared verbs -------------------------------------------------
      embertrail: { speedMul: 1.3, life: 5, cool: 0.9, band: 40 }, // ember: THE EMBER SUN RUSHES — the world's frantic lunge (its charge accent, 1.3) that LEAVES ITS PATH BEHIND: the lunge line lands as a molten seam (the crack system, the foundry's tear wearing the cave's magma: dark gap + white-hot rim + the cooling hiss). The lunge is the tell AND the hazard's ghost — read the dash, step off the line, and the line STAYS ~1.5 verb cycles (shorter than the foundry's 8: a seam, not a plate).
      frost: { n: 14, speed: 100, radius: 11, life: 3.4, color: '#9fd8ff', patchR: 34, patchLife: 2.2, slowMul: 0.55 }, // frost: THE GLACIER RINGS — the radial ring wears the world's own ice (the Warden's spore hue) and runs SLOW (100 vs 150) — you can watch it come. Each shard that dies drops a CHILL PATCH where it fell (a small ground pool, patchLife): standing in it drags your feet (slowMul on plain movement — dash is still free, the counter costs the dash). The ring's edge becomes a field of frost: the room remembers where the ice landed.
      darkspawn: { fade: 0.6 }, // abyss: THE DEEP CONVENES — the summon's motes do not spawn, they CONDENSE: each one rises out of a faint shimmer over 0.6s (the tell is the shimmer, visible from frame one). The abyss's creatures live in the dark; they arrive the way the deep does. A 0.6s fade at a reactable 240-340px (the b57 summon spacing) is a head start, not an ambush.
      splash: { n: 10, speed: 90, radius: 12, life: 5, color: '#4a3b7a' }, // inkwell: THE NIB SPLASHES — the ring goes FAT AND SLOW: ten heavy ink blots (12 vs 7, 90 vs 150, life 5 vs 3.2) in the ink's own violet. The same verb, the world's weight: you have time to see the blots, and the blots have the room to cross you.
      vortex: { dur: 1.2, step: 0.1, arms: 2, spin: 0.55, speed: 170, radius: 6, n: 12 }, // candy: THE PEPPERMINT SPINS — the radial ring uncoils into a TWO-ARM SPIRAL: 12 shots per arm released over 1.2s, each release turning the spiral (spin). The peppermint's disc spins up while it throws (the body is the tell). Volume is close to the base ring (24 vs 18) but spread over a second, so the read is "the swirl is the clock" — you kite the arms, not the instant.
      bloom: { n: 5, tell: 0.8 }, // garden: THE HORNET CALLS THE BLOOM — the summon's ring becomes SEED PODS: five marked spots sprout (a 0.8s tell you can plan around), then the motes break ground exactly where you saw them grow. The garden's fairness grammar: nothing in this world appears that you did not watch appear.
      double: { pause: 0.35 }, // numbers: THE LEMNISATE SPLITS ITS PATH — the charge becomes a DOUBLE LUNGE: first lunge, a 0.35s hold (the body runs white-hot, the line locks), then the SAME line again — ∞ is a path that continues. The tell is the pause: you left the line for the first pass, you do not re-cross it for the second.
      thrust: { speedMul: 1.35, dur: 0.4 }, // desert: THE SCORPION STINGS — the lunge goes FAST AND SHORT: 1.35× charge speed for 0.4s (vs 0.55) — a needle, not a hammer. The windup is the base telegraph (readable); the answer is the same as any charge (step off the line) with less of it.
      fission: { n: 2, hpMul: 0.45 }, // microbe: THE DISH FISSIONS — the motes the phage SUMMONS are live cells: one that dies splits into two (hpMul of a FRESH depth-scaled mote — daughters start small and stay small, ONE generation — daughters never split, so the colony is a pressure beat, not a snowball). Killing the mob FEEDS the mob: the counter is burst damage (well/aoe/fuse) or kiting the cells out before they pop. Same size as the parent (the R59.21 floor is non-negotiable) — the split is in the count, not the silhouette.
      // --- new named verbs (join the roll at their phase) -------------------------
      meteor: { weight: 0.25, n: 4, tele: 0.9, fall: 0.45, gap: [170, 260], r: 70, dmgMul: 1.3 }, // starlight: THE PULSAR SHEDS ITS STARS — four stars lock on the player's position + a ring around it (staggered 0.25s), each with a 0.9s marked tell, then a 0.45s fall and a small AoE (r × dmgMul, the Warden's tier dmg). The marks are the strike's grammar (they sit where you WERE): standing still is the kill, moving is the answer.
      overclock: { weight: 0.25, windup: 0.8, dur: 3.0, speedMul: 1.5, tempoMul: 0.65, cooldown: 1.2 }, // circuit: THE CORRUPT CORE OVERCLOCKS — a 0.8s windup (the Core stands still and runs white-hot), then a 3s FRENZY: it moves 1.5× and its verb clock runs 0.65× — the pressure beat. The frenzy is visible on the body (the white-hot lerp) and the clock (you can feel the tempo). When it burns out the Core COOLS (a 1.2s drift at 0.5×, the vulnerable exhale — the fight's pressure/release hinge, worn by the boss instead of the phase shift).
      spore: { weight: 0.25, windup: 0.8, speed: 200, radius: 44, color: '#b9bec9', burstR: 80, dmgMul: 1.15, darts: 8 }, // b59.124 (player, device: "make the spore 4x bigger and spawn 8 enemies instead of 2"): radius 11 → 44, darts 2 → 8. // swamp: THE HERON DROPS THE BOG-SPORE — a 0.8s windup (the heron dips its head, the aim-lock grammar: the blob locks on where you WERE), then a heavy slow spore lobbed at the locked spot. In flight it hits like any Warden shot; on landing it PUFFS, bursts (burstR × dmgMul, the Warden's tier) and splits EIGHT darts out of the mud. The arc is slow (200) — the read is "step off the puff", and the darts are the tax for staying close.
      aegis: { weight: 0.25, windup: 0.6, dur: 2.2, dmgMul: 0.35, hp: 240, burstN: 18, burstDmg: 1.2, burstSpeed: 190 }, // crystal: THE GEODE RAISES THE FACET WARD — a 0.6s windup (the facets assemble, visible), then a 2.2s SHIELD: damage taken drops to dmgMul while the ward holds hp (each hit counts full against it, so a focused burst BREAKS the ward early — the shield is a window to spend your tools on, or kite). When it drops (time or break) the gem RELEASES its stored light: a full radial ring (burstN × burstDmg) — the stored pressure finds an outlet. The campaign's first defensive verb: the boss gets harder for a beat, and the beat has a cost.
      shock: { weight: 0.20, minPhase: 3 }, // b59.80 (player: "just one number per ability that decides when it's done"): the shockwave's single unlock dial — a 0-based phase index, same grammar as the zone verbs below. 3 = the 4th phase: only a 4-band Warden (d10+) ever reaches it (at 1/4 HP); d1-9 max out at phase 2 or below and never earn it. (Replaces b59.79's "last band of a 3+ band Warden" special case — same idea, one number; d7-9 lose it.) The red-zone tell, the full sweep, the budget and the 4.5s cooldown are untouched.
      // --- b59.81: the base trio's dials, made explicit ----------------
      // charge/radial/summon have always been pool-residents from full HP
      // (the b59.15 learnable read); the one-number system says every
      // ability wears its number, so the 0 is written down and the pool
      // consumes it like every other dial (behavior is byte-identical:
      // phase 0 >= 0). Their WEIGHTS are the archetype ladder in
      // wardenVerbPool (A1 0.40/0.30/0.30, A2 0.30/0.25/0.25, A3
      // 0.25/0.20/0.20) — the dial gates WHEN, the archetype sets HOW OFTEN.
      charge: { minPhase: 0 },
      radial: { minPhase: 0 },
      summon: { minPhase: 0 },
      // --- b59.37 (player: "add some additional attacks the warden can do" +
      // "some moves should be locked until certain phases") ------------------
      // The base pool's moving-zone verbs — world-invariant (like charge /
      // radial / shockwave: EVERY Warden owns them), but PHASE-LOCKED so the
      // fight earns them one threat at a time: the phase spine is the unlock
      // ladder. minPhase 1/2/3 — the b59.15 learnability contract holds in
      // full: a new move is never part of the phase-0 read, so the 1-phase
      // Wardens (d1-3, the learnable first gate) play byte-identical, and a
      // 4-phase Warden (d10+) climbs the whole ladder: sweep when it
      // commits, field when it hunts, echo when it is desperate.
      // Same fairness grammar as every act: the tell is visible from frame
      // one and a reader has a clean answer (leave the slab, triage the
      // field, keep moving off the trail). All three are the shape the old
      // menu lacked — a MOVING ZONE (nothing before was a zone that moved).
      sweep: { weight: 0.14, minPhase: 1, fuse: 2.0, chainFuse: 3.0, sizeMul: 0.55, flash: 0.5, dmgMul: 1.8, n: 3, nPhase: 3, stagger: 0.35 }, // THE CAVE DROPS — b59.161 (player, device: the phase-3 chain of three is "too big"; follow-up: "the sweep disc is fine size at the start when it's just one" + "maybe the laters would be ok if the detonate time was increased"): the SIZE stands (0.55 — the single disc is player-validated), and the CHAIN detonates slower — chainFuse 3.0 vs the single's 2.0. The math: a chain disc is 794px across on a phone; a full cross at top speed (290px/s) is 2.74s, so the old 2.0s fuse made the three-disc wall UN-CROSSABLE. 3.0s makes the wall crossable (0.26s margin) and a centre escape has 1.63s to spare. The pie clock rides d.fuse, so the read stays truthful (b59.41 player: "the slab — I'd rather it just appear under you and give you time to move out") — a scorch disc appears UNDER YOUR FEET with a pie-clock fuse (2.0s — the answer is to walk out of it), flares white-hot 0.5s, and DETONATES (1.8× the tier dmg, one hit). From phase 3 (the "desperate" tier) it drops n in QUICK SUCCESSION. b59.131 (player, device: "all the sweeps end up on top of each other — spread them out more, each one should only just touch the last and walk towards the player"): the discs no longer STACK on the player — the first still lands under the feet, and each next one lands one DIAMETER from the last, walking toward where the player IS when it falls (standing still, the chain walks past the player along the Warden→player line locked at the cast); the chain stays in the room (the arena rim clamps it). The cave remembers, and you can only leave one at a time
      field: { weight: 0.14, minPhase: 2, slam: 0.6, n: 5, r: 240, appear: 1.0, step: 0.45, fuse: 2.5, maxSpawn: 450, dmgMul: 1.2 }, // b59.175 (player: "make field 2.5s"): the pie fuse is 1.0 → 2.5 — every zone ticks a full 2.5s before it pops (the pie clock rides the zone's fuse, so the read stays truthful; the appearance stagger — first 1.0s after the press, 0.45s apart — is unchanged, so the verb now spans ~5.9s and up to ~5 zones can be live at once: the floor is a room to triage, not a reflex test). b59.161 (player, device: "one is too small and too clustered" — this one): the zones were r184 with ALL five centres inside 220px of the player — a huddle of small pops. Now r240 (a 480px-wide floor commitment each) spread to 450px — the floor still writes itself AROUND you (the b59.99 fairness: nothing on the far side, own 1.0s fuse each), just across the room instead of in your lap. b59.99 (player: "still too small (at least double area)... shouldn't all appear at once — same duration but stagger their appearance, and a max distance from the player"): r 130 → 184 (AREA ×2), zones APPEAR one at a time (first 1.0s after the press, 0.45s apart, nearest first), each with the SAME 1.0s pie fuse (was: all five marked at once, staggered fuses 1.0–2.8s), and none spawn more than 220px from where you stand (was: anywhere in 75% of the arena — the far-side spawns are gone). b59.114 (audit): the "levers" note here described considered-but-unbuilt values — the line keeps n 5 / appear 1.0 / maxSpawn 220. // THE CAVE SETS THE FLOOR — a 0.6s press, then the floor starts writing itself: one zone appears near you, ticks 1.0s, pops; the next appears 0.45s later (nearest first — the triage order is the appearance order), and so on. Fairness unchanged: nothing is on the floor before its own full countdown
      echo:  { weight: 0.14, minPhase: 3, telegraph: 0.7, n: 4, r: 55, first: 0.7, step: 0.4, dmgMul: 1.0 }, // THE CAVE REMEMBERS — a normal charge (a 0.7s tell, the base lunge) that PLANTS its path: four zones stay on the lunge line and pop staggered after it ends. Crossing the line to dodge is fine; lingering on it is the tax
      // b59.41 (device: "a lot of the warden attacks rely on the player being
      // nearby… the player is kiting at maximum range") — the ROOM-VERBS:
      // three moves that land on you from anywhere in the arena. None of
      // them care how far you stand; all of them are told from frame one.
      seam:  { weight: 0.16, minPhase: 1, mark: 1.0, flash: 0.35, width: 120, dmgMul: 1.3 }, // THE CAVE CUTS — a full-arena line locks at YOUR position (perpendicular to the room-center→you axis: the cross is a run toward or away from the center). 1.0s tell, then the seam flashes 0.35s. Kiting at max range, it still lands on you. b59.45 (device: "telegraph the full AoE clearer, and wider"): width 34 → 60 — the band is the hazard, and at phone scale 34 world-px was a ~12px smudge the eye read as the dashed centreline's glow. b59.49 (player: "double the width of the aoe"): 60 → 120 — the hit test and the drawn band both read this one value, so the hazard and its picture stay 1:1
      pursuit: { weight: 0.16, minPhase: 1, n: 2, stagger: 0.35, speed: 195, turn: 2.4, life: 6.0, radius: 18, dmgMul: 0.9, flank: 1.1 }, // b59.143 (player: "instead of spawning both chasers in front of the warden we do one to the left and one to the right (still spaced out in time) it might make the players dodging more interesting"): the hunters FLANK — each exits ±flank (1.1 rad ≈ 63°) from the Warden→you axis, opposite sides, lead side random per cast, the 0.35s stagger kept: two arcs arriving from opposite directions instead of one converging column (they still home at 2.4 rad/s, so the flank is the early read and the axis is where they converge). // b59.142 (player, on the test/pursuit.html capture: "In the many runs I've done I've only ever see it do 2. I think 2 is fine, but it should be on purpose"): n 3 → 2 BY DESIGN. The capture caught why the player had only ever seen two: the cast window (0.6 + stagger×(n−1)) ended on the SAME frame the last hunter was due, and float drift (inexact 1/60, stateT 1.3 vs pursuitT 0.6/0.35 subtraction histories) flipped the state to chase ONE FRAME early — silently dropping hunter 3 (smoke Y b59.142 pin: pursuitLeft ended at 1, deterministic at dt=1/60). The verb the player actually experienced was always 2 hunters; the number now matches the experience. // THE CAVE SENDS HUNTERS — two slow homing orbs leave the Warden and chase YOU. 195px/s against your 290 — outrunnable in a straight line, but they turn (2.4 rad/s) and the arena rim is a wall, so a long kite gets caught. 6s life: the hunters fade if you never turn
      // --- b59.38 (player: "all wardens should have their own move unique to
      // the theme... those that already have one but it's too subtle replace
      // with something truly unique") -------------------------------
      // The twelve WORLD SIGNATURES: every world now owns a NAMED move that
      // no other world has — a real verb with its own state and shape, not a
      // costume on a shared move. The signature-lead system (the Warden
      // leads with the highest-cooldown move it's allowed in that phase)
      // makes each one the fight's heartbeat: these cooldowns (8-10s) always
      // outrank the base zones (5-7s), so the world's big move is the move
      // that keeps coming back. minPhase 1 = the fight earns it when it
      // commits; minPhase 2 = when it hunts (the control/infection verbs).
      unravel:  { weight: 0.25, minPhase: 0, tell: 0.7, stagger: 0.25, speed: 430, radius: 13, life: 1.1, dmgMul: 0.9 }, // neon: THE BODY UNRAVELS — the Warden splits into THREE light segments that each lunge on their OWN line: three tells at once, three fast darts staggered off them. The answer is the same as any charge line (leave the line) ×3 — the read is "three ghosts, three lines, each one real".
      sunsets:  { weight: 0.30, minPhase: 0, telegraph: 0.7, poolR: 130, life: 5.5, tick: 0.8, dmgMul: 1.6, growMul: 3, growDur: 5 }, // ember: THE SUN SETS — a normal lunge that ENDS in the verb: where the impact point lands, a molten pool stays and burns on contact (tier × 1.6, a 0.8s burn cadence, i-frame gated) for 5.5s. The lunge was the tell; the pool is the tax. Leave the impact point and the sun has set. b59.132 (device: "it places a tiny damage that disappeared very quickly, no difficulty"): the pool is a real floor commitment (260px wide, 1.6× the tier burn). b59.158 (player, device: "it just drops a black blob under it and disappears; make it grow to 3× over 5s"): the pool now GROWS from poolR to poolR×growMul (3×) over growDur (5s) — an expanding hazard that reaches a player who already dodged the lunge, then sets. It burns as it swells (the tick rides the live r).
      stillness: { weight: 0.30, minPhase: 0, hold: 2.0, ice: 5.0, iceDamp: 2, iceSpeed: 2, speedMul: 1.6, dur: 0.5 }, // b59.124 (player, device: "the actual effect isn't strong enough either — double or triple it"): the player chose the SLIPPERIER axis (same 5s) — grip 22 → 2, you barely brake on the rink. The visual went from a faint sheen to a bright-cyan arena-clipped rink with white streaks (render.js). // frost: THE STILLNESS — the room FREEZES: the swarm locks for the hold, the floor turns to ICE for `ice` seconds (the grip goes: player movement damp 22 → iceDamp — you glide, you overshoot, you can't stop on a dime; the DASH keeps its commitment — the counter costs the dash you already pay, the Glacier patch grammar b59.28), and THEN the Glacier lunges at 1.6× (0.5s) ONTO the rink. b59.53 (player: "it does nothing — I kill the frozen swarm instantly, and why would it freeze its own minions?" → "make the floor visually and physically slippery for a short time, maybe 5s with a decent cooldown"): the freeze now turns the floor to a 5s SLICK on the signature's 10s cooldown. The calm is the tell, the ice is the tax, the lunge is the sting. b59.135 (player, device: "the ice floor should also double the player's normal movement speed to really make it felt"): the rink is FAST too — `iceSpeed`× normal top speed while on ice (game.js normal-move path; the dash keeps its own committed speed, same grammar as the grip).
      cloak:    { weight: 0.30, minPhase: 1, vanish: 0.8, holdFreeze: 0.5, gap: 150, track: 3, stingN: 10, stingSpeed: 190, stingLife: 1.0, stingDmg: 0.7 }, // b59.176 (player, device: "feels unfair — pause the indicator 0.5s before it emerges and have it come out THERE instead of chasing the player the whole time"): the mark's chase FREEZES for the last holdFreeze — during the final half-second the lure light stops moving (its growing swell keeps counting down) and the Warden surfaces exactly where the light froze: the landing spot is KNOWN before the sting leaves. Total cloak = vanish + holdFreeze = 1.3s. b59.86 (device: "still no discernable tell while it's hidden — I thought you fixed that"): the b59.62-64 fix built the mark's LOGIC (locked, chasing, truthful) but the mark itself was a whisper — a 2-3px phone dot at ~50% alpha and a 6-26% opacity pool in the campaign's darkest world, behind the player, for 0.8s. It fails the legibility floor: a soft glow that dissolves into a glow field. The draw now (render.js): (1) the lure light gets a near-white CORE + a bright rim ring (~2× size) — a lure that keeps its silhouette on black; (2) the surfacing pool becomes a COUNTDOWN RING that tightens from the sting's reach (stingSpeed × stingLife = 190px — the danger circle: stand outside it and the 10-shot radial is harmless) down to the surfacing spot as the 0.8s runs out, at real opacity; (3) the seam trail reads (0.28 → 0.5). The move's timing is untouched — the tell was always there, it was just invisible.
       // abyss: THE CLOAK — the Deep One VANISHES (untargetable: shots pass through it for 0.8s). b59.62 (device: "indicate where the warden will reappear") locked the reappearance; b59.64 (device: "let it chase you a bit — doesn't have to have a predetermined end point, just telegraph it") made the mark a LAGGING PURSUIT: it starts where it vanished and chases the live "150px behind the player" point at rate `track` (3/s). Standing still lets it settle behind you (the old ambush — the sting reaches 190px, you're 150 from it); sprinting or dashing puts the sting out of reach (steady-state lag ≈ player-speed/track ≈ 97px, so the mark ends ~247px behind a runner). The whole journey is drawn as the burrowing lure light + seam (render.js): watch the light, run the other way.
      bleed:    { weight: 0.30, minPhase: 1, tele: 0.7, r0: 40, r1: 110, growT: 2.5, life: 4.0, tick: 0.8, dmgMul: 1.0 }, // inkwell: THE BLEED — a heavy blot lands (aim-locked on where you WERE, the stomp's grammar) and SLOWSLY SPREADS across the floor (40 → 110 over 2.5s) while it bites where it reaches (× 1.0, 0.8s cadence) for 4s. The ink does not stop: the answer is to keep moving off its edge, and the edge is the clock.
      pinball:  { weight: 0.30, minPhase: 1, dur: 3.5, n: 3, speed: 170, r: 16, dmgMul: 1.0 }, // candy: THE GUMDROP PINBALL — three gumdrop balls leave the Warden and BOUNCE around the arena off its walls for 3.5s, biting on contact (× 1.0). They are bodies, not zones: they move, they ricochet, you weave the traffic. The walls are the clock.
      nest:     { weight: 0.30, minPhase: 2, hatchEvery: 1.5, hatches: 4, hatchN: 3, nestHp: 60, nestR: 24 }, // garden: THE NEST — the hornet builds a nest on a marked spot (0.8s sprout, the garden's grammar: you watched it appear) that HATCHES a wave of bugs every 1.5s — and the nest is a real, SHOOTABLE body: break it and the move ends (the campaign's first boss-owned object you can answer with your tool, not your legs). It withers on its own after 4 hatches.
      gaze:     { weight: 0.25, minPhase: 2, lock: 0.8, boltSpeed: 520, boltR: 20, root: 0.8, dmgMul: 0.5 }, // b59.124 (player, device: "bullet too small and didn't even always live long enough to reach the point it targeted"): boltR 10 → 20, and the bolt's life is now DISTANCE-BASED (entities.js: it lives exactly long enough to reach the locked point + a beat — the old fixed 0.8s boltLife expired ~416px short at 520 px/s and is retired). // myth: THE IDOL'S GAZE — the sentinel LOCKS a line (the aim-lock grammar) and FIRES a bolt down it: a hit ROOTS the player in place for 0.8s (× 0.5 dmg — the control is the verb, the damage is the garnish). DASHING breaks the root (the counter costs the dash you already pay); stepping off the line is the free answer. b59.46 (device fold): lock 0.7 → 0.8 — "I didn't see any telegraph" on device: the line is now loud (dark underlay + bright core + a marker at the locked point, render.js) and the bolt is a trackable green dart, but the tell also gets a full extra tenth to be READ.
      fork:     { weight: 0.30, minPhase: 1, cast: 0.5, speed: 330, dmgMul: 1.3, lead: 136, half: 136, tail: 24 }, // b59.179 (player, device: "1 it despawns if it bumps into the warden, it should only be a hazard for the player. 2 it doesn't need a red indicator on it, it is the indicator. 3 it should be huge and wide, just the head of the fork, bigger than the warden"): (1) the three-shot stop is GONE (shots retired) — with a Split-fan build the player's own bullets, all converging on the Warden, were killing the fork mid-crossing and it read as "it bumped into the warden and vanished"; the fork is now a pure player-side hazard that ALWAYS completes the rim-to-rim crossing (the counter is the dash's i-frames + walking off the lane). (2) the red-hot comb overlay is GONE — the steel silhouette crossing the room at 330 px/s IS the tell (the same "the crossing is the telegraph" grammar b59.129 established). (3) the draw is now JUST THE HEAD — no long handle: a huge 4-tine fork head (2×half long × 2×half wide = 272px, over 3× the Warden's 80px body) whose drawn span IS the sim's bite circle (lead±half, unchanged — balance untouched), tines-first; tail 168 → 24 (the short neck stub's extent behind the body centre). b59.176 (player, device: "the fork is supposed to cross the full arena"): the despawn ran on the BODY CENTRE clearing the far rim (+40) — but the drawn handle reaches 0.495×340 ≈ 168px BEHIND the centre, so the fork popped out with its tail still in the room. `tail` (the render's handle extent, 1:1 like lead/half) extends the lane so the WHOLE fork clears before it vanishes. b59.176 (player, device: "still drawing black line after, didn't you fix that?"): the crumb-scraped GROOVE is CUT — a 2.5s dark scratch on the tablecloth read as a black line that outlived the fork; the crossing now leaves nothing behind. b59.158 (player, device: "move 1.5× as fast, be much wider (~4×), and cross the WHOLE arena — now it despawns like halfway"): speed 220→330 (1.5×) and half 34→136 (the hit/comb radius, 4× wider — the draw and the bite share this one number, b59.114 1:1). The LENGTH fix is in entities.js forkCast: len was `dl + arenaR` (it despawned mid-arena when the player was near the spawn side); now it's the full rim-to-rim chord so the fork always exits the far rim. b59.129 origin: NO PRE-TELEGRAPH — the Warden simply STOPS (the 0.5s read), the fork surfaces at the rim on the kitchen side, and crosses tines-first until it exits the far rim — GONE. The Warden ATTACKS ON while it crosses (the flight runs state-independent); the 8s heartbeat starts at the DESPAWN (in flight, the fork sits out the pool by its own presence — wardenVerbPool's e.forkA guard). Draw: ONE connected silhouette (steel handle flowing straight into a red-hot 4-tine comb); the comb's span IS lead±half (136±136 = 0..272 ahead of the body centre). Three shots stop it mid-crossing (the counter keeps; the stop despawns it). One tine hit per crossing (1.3×). b59.85 history: a cosmetic "groove" scar followed the lane for 2.5s — cut in b59.176 (device: it read as a black line left behind).
      chalk:    { weight: 0.25, minPhase: 2, mark: 0.4, shrink: 1.0, r0: 150, r1: 25, dmgMul: 1.6 }, // numbers: THE CHALK CIRCLE — one PRECISE circle locks on your position and SHRIKS (150 → 25 over 1.0s), then detonates at its final radius (× 1.6 — the deadliest small hit in the menu). The whole shrink is the tell and the 150px is trivially clearable in 1.4s: the numbers' instrument punishes the player who stands still in the middle of the math.
      whip:     { weight: 0.30, minPhase: 1, windup: 0.55, swing: 0.4, r: 400, arc: 2.0944, sweep: Math.PI, dmgMul: 1.3 }, // desert: THE TAIL WHIP — the scorpion raises its tail (0.55s — b59.114 audit: 0.5 sat 0.05s under the standing 0.55s tell-window floor; the crescent held 0.4 alpha from frame one, so the window was the only gap, 0.05s topped up — a 120° crescent around its OWN body aimed at where you are) and SWINGS it through 180° (0.4s, × 1.3, one hit per swing). b59.114 (audit, FE): the swing now CRACKS (whipSwing, a high-band transient) and the windup no longer borrows the Foundry's stomp groan (silent — the crescent carries the read): a MID-RANGE arc that punishes staying within 400px of the Warden (b59.75, player: "double the radius of the scorpion warden theme attack slash thing" — r 200 → 400; the telegraph crescent and the hit band share this one value, so the read and the bite scale together).
      carrier:  { weight: 0.25, minPhase: 2, mark: 1.0, dartN: 6, dartSpeed: 210, dartR: 8, dartLife: 1.0, dartDmg: 0.6, puffR: 60, puffDmg: 0.8 }, // microbe: THE CARRIER — the phage MARKS a swarm cell (it visibly SWELLS for 1.0s — shoot the marked cell and the move fizzles: the third shootable counter), then the cell BURSTS into a puff (× 0.8) and six darts. It infects the mob: the field you are killing becomes the threat, and the swelling cell is the tell you can answer with bullets.
    },
    warn: 4,          // R47 PLAYER CALL (device): "enemies less and less then a warden
                      // suddenly appeared" — the last 4s before the 90s mark carry a
                      // building rumble + tremor (the red edge pulse was cut
                      // with the b57 reservation — red edges mean ONLY "you
                      // are about to die"), so the arrival is HERALDED, not
                      // sprung.
  },

  fx: {
    maxParticles: 520,
    maxMotes: 420,
    shakeDecay: 4.5,
    hitStop: 0.03,
    killBurst: 14,
  },

  // The deep's moment (R37, b59.31 recurring): every 4th Warden KILL (4, 8,
  // 12… — count kills, not spawns), the arena takes a breath of dark and
  // offers THREE of the not-yet-held deep cards (or a decline). Owned cards
  // leave the pool; when all ten are held the deep falls silent. The 4 (not
  // the 5) is the player's call against FE's P1 (round 4): the 5th kill lands
  // ~7.5-10 min in and a normal run never met the deep. FE R37: the kill —
  // not the spawn — is the release beat.
  deep: {
    offerDepths: [5, 10, 15], // b59.116 (player: "move the deep offerings back to just at 5, 10 and 15"); b59.122 (player: "deep offer should appear on killing depth 5,10,15 warden"): the deep speaks when the WARDEN OF depth 5 / 10 / 15 FALLS (game.js Warden death) — the 5th / 10th / 15th Warden kill, three fixed, predictable rewards. The b59.116 descent trigger is retired (the door-moment read as "before the fight"); b59.31's every-4th-kill recurrence stays retired; the finale guard and the owned-cards-leave-pool rules carry over.
    // Simulacrum: the second body's fixed offset beside the main. 60, not
    // 26 → 60 (FE P0-1, b59.32): at phone scale (vs ≈ 0.36) 26px was 9px
    // centre-to-centre — sub-body-width, so the echo fused into the main's
    // silhouette. → 112 (b59.33, PLAYER CALL): "a big enough gap that the two
    // don't overlap." The binding body is the WIDEST solid disc, not the neon
    // circle: the garden LADYBUG's elytra draw at 21·1.35·1.15·1.25 = 40.75
    // world-px radius (the ant's head disc is ~40.2), so two beetles need
    // centres ≥ 81.5 apart just to avoid overlap — 60 merged them by ~21. The
    // gap must also survive PHONE scale (ss ≈ 0.36): 96 left a 14.5px gap at
    // ss=1 but only ~5px on device (the glow bloom bridges that and they read
    // as touching). 112 = 2×40.75 + 30.5: a clearly-separate meadow gap on
    // phone (~11px), and a plainly-two read in the narrow worlds. tint:
    // b59.33 PLAYER CALL — the echo BODY is now the same warm-gold as the main
    // (no tint; the 112 gap says "two", not the colour). `tint` survives ONLY
    // as the echo's EVENT identity: the mint death-shatter burst + the screen
    // flash + the pick beat (game.js/mutations.js) — event identity, never the
    // body itself and never a HUD channel (b59.33: the HP bar is two RED
    // halves — equally real; the old mint echo bar is gone).
    simulacrum: { offset: 112, tint: '#b8fbc6' },
    shatters: 2,          // Remembered: shatters per run (b59.157 player call: 3 → 2 — two extra lives, shown as two hearts)
    shatterGap: 4,        // Remembered: seconds of absence (b59.157: the 20-drive floor is gone — the shatter works at any drive)
    wadded: { dmgMul: 2 },  // b59.112 Wadded Shot: the salvo fuses — 2× the SUM of its shots' damage, the sum of their sizes
    novaStep: { dmgMul: 6, radius: 200, knockback: 800 }, // Nova Step: the dash detonates
    deadfall: { dmgMul: 2, radius: 80, knockback: 300 },  // Deadfall: kills detonate
    // b59.149 (player, on the AC's P0 + "the actual attack should be wider
    // too", then "a bit thinner, match the player diameter"): the band IS
    // the attack — halfW 15 → 40 → 21: the corridor is the player's DRAWN
    // diameter (radius 14 × drawScale 1.5 × 2 = 42px). The ribbon draws
    // the band exactly (2× halfW), so the visible fire IS the damage area.
    emberwake: { dur: 4, halfW: 42, dps: 1 },  // b59.148 Emberwake (deep): the burning dash trail — 4s, a halfW band (b59.157: 21 → 42, 2× wider), creatures on the line (INCLUDING the Warden, b59.157 player ruling) take dps× shot damage per second
    // b59.127 (player) Deep Slam: the dash's i-frames become a 50/50
    // EXCHANGE — the dashing body takes `share` of body contact, and the
    // creature it touches takes the rest. Shots and zones are untouched
    // (the dash keeps its i-frames against everything but bodies).
    deepSlam: { share: 0.5 },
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
