# DEEP DIMENSIONS — Design Brief (the GLOWWORM brief, pre-R46)

> "Feed. Glow. Survive."

A top-down, auto-attacking arena roguelite. You are a tiny bioluminescent
glowworm trapped in a lightless cavern. Steer, dash, and let your light do
the fighting. Feed on light-motes, evolve through mutations, and survive
escalating waves of cave-creatures.

## Core fantasy
You are small and fragile, but your glow is a weapon. The more you feed and
evolve, the brighter and more terrifying you become. Staying in flow (keeping
the combo) makes you a beacon — and everything wants to reach the light.

## Controls
- Move: WASD / Arrow keys (8-way) — or the left-half virtual stick on touch
- Dash: Space / Shift (short burst + brief invulnerability, on a cooldown)
  — or, on touch, a tap anywhere on the right half of the screen
- Pause: P / Esc — or the pause button on touch (tap the screen to resume)
- Mute: M
- Start / Retry: Enter or click (any tap)

Combat is automatic: your light fires at the nearest creature. The player's
only jobs are *positioning* and *dashing*. Comfortable and accessible, but
skill still matters (kiting, saving the dash, baiting packs).

## Loop
1. Wave director spawns creatures from the edges, scaling with time ("depth").
2. Kills drop ONE light-mote carrying the kill's full worth (b59.42,
   player — the old one-mote-per-XP-point spray read as clutter) → magnet
   pulls it in → level up.
3. On level up: the world freezes; pick 1 of 3 **mutations**.
4. **Portal acts** (R39): each act is 90 s long and ends on a **Warden** at
   the 90s mark. The cave falls quiet while the Warden lives; when it dies
   the whole field bursts into light-motes and a **portal** opens where it
   fell. The 90s clock stops, nothing spawns, and the world stands still —
   a true breath. You walk into the portal to descend: new depth, new world,
   and the heartbeat restarts (the next Warden lands at the 90s mark of the
   new depth). The descent is a beat you *take*, not a transition that
   happens to you. Unclaimed motes convert to XP — no light is left behind.
5. **The worlds** (R39): depth 1 is the original neon cave; every descent
   after that is a randomly chosen world (never the same world twice in a
   row). A world reskins everything that has an identity — player, swarm,
   Warden, projectiles, motes, and the cave itself — while the simulation
   underneath stays byte-identical (same creatures, same verbs, same
   numbers — with the one player-authorized exception: a world's optional
   `tune:` block, data-only, Case N range-gated; see "World themes" below).
   Twelve worlds are shipped (neon, ember, frost, abyss, inkwell, candy,
   starlight, circuit, ocean, garden, myth, pantry);
   the campaign targets ~20 (see "World themes" below).
6. On **the descent into depth 5, 10 and 15** (b59.116: the descent gates —
   replaces b59.31's every-4th-Warden-kill recurrence): the field's
   release plays, then the dark breathes for a beat and **THE DEEP OFFERS** —
   three of the ten not-yet-held deep cards, or pass (declining is a real
   branch). The deep's cards are rule-inversions, not stat bumps: they
   re-shape the rest of the run. The screen is its own EVENT (b59.41, player — "dark and
    gothic and bold, drawing all focus"): a near-black violet field with a
    slow breathing halo, one heavy 900-weight pale title, the cards as the
    brightest things on screen (deep violet frames, staggered rise) —
    clearly not the amber EVOLVE screen — and its own voice when it opens
    (a floor-drop sub, an A3+C4 minor third carried IN the phone band, a
    detuned-saw distortion growl, one dim bell: "a church no one visits";
    FE b59.41 — the old 55/65Hz interval was below the phone speaker and
    the event lost its signature).
   (The offer and the portal are independent beats: the 5th kill opens both,
   you resolve the cards, then walk through.)
7. Die → game over with stats (the headline is the run's TIME — b59.125:
    the score is gone; a run is judged by DEPTH and the time to reach it,
    and the best run is the ledger's top row). The game-over
    screen names the route you fell through — the world-path line
    ("the Neon Cave → the Ember Deep → the Study"), last entry = where you
    died. The names are place nouns ("the Frost Hollow", not "the Frost" —
    FE's condition). Retry is a real **DESCEND AGAIN** button (b59.41, device — a
     stray tap mid-fight skipped the end screen): the screen WAITS 1.8s
     after death before any input counts, the button sits dim and dead
     until the wait is up, then pulses; ENTER works, also after the wait.
     Tap-anywhere no longer means "retry" — it only starts a run from the
     title.
8. **The auto-save — your last portal** (b59.113, player): every descent
   writes the run's persistent slice to one `localStorage` blob
   (`deepdimensions.save`, stamped with the build number): the route
   (depth, theme, worldPath), the **pick log** (every card pick in the
   order it was made — the build is a REPLAYED history, not a stat
   snapshot, so a card that scales off another's apply-time state lands
   exactly as it did in the live run), the body's scalars (HP, level,
   XP), the run's scalars (time, depthTime, kills, Warden kills —
   b59.125: the score is gone), and the
   echo's pool (with Simulacrum). In-flight state is deliberately NOT
   stored — projectiles, Warden state machines, glow, streak: a resumed
   run re-enters the world it descended into FRESH, the Warden fight
   still ahead, and the resume cost is exactly "what you earned since
   the last portal." The menu asks, on the player's terms: with a save
   present, PLAY presents **CONTINUE / DELETE &amp; START NEW / BACK**
   (ENTER confirms the continue); the pause menu carries **QUIT RUN**,
   which asks ("progress since the last portal is lost") before taking
   the player to the menu — quitting is not dying (the run is not
   recorded), and the last portal's save stands. A run that ENDS (death
   or surfacing) retires its save; a version-mismatched or corrupted
   blob is discarded, never loaded (QA B2's shape rule).

## Systems
- **Player**: HP, move, dash (i-frames + cooldown), auto-weapon, magnet, Presence's proximity field (b59.44 — creatures in range take +12%/level from you; the flat-regen lane is gone with Slow Mending, the rejected pair's healing was the death of it).
- **Glow — the power** (R48 overhaul; the old dim state is GONE): your light
  is a POWER, not a survival chore. It decays constantly; kills, motes, and
  Warden kills feed it. At **60+ you are BRIGHT**: your light hits +20% and
  the lantern-holders' push-back stands (the lantern card keys its own 60).
  Below 60: nothing. No penalty, no hidden state, no heal, no lost-sight, no
  blind Warden — glow 0 is simply "no bonus" (player directive: the dim
  mechanics were "weird and unintuitive… the player will never actually
  pick up or understand any of this"). The halo *is* the meter, and since
  R37 the meter is legible: a GLOW bar under the HP bar with a notch at the
  60 BRIGHT line, the fill lighting up hot gold while BRIGHT, and a standing
  "BRIGHT — lantern lit · +20% damage" tag. Crossing into BRIGHT plays a
  soft two-note tick (First Light's card turns the crossing into a full
  flare burst instead).
- **Creatures**: mote (chaser), dart (fast), husk (tank), spitter (keeps its range and attacks across it — a telegraphed overshoot LUNGE; b59.23: basic enemies are contact-only, projectiles are reserved for the player and the Warden),
  Warden (boss, each act — hunts you, in every state of your light).
- **Portal act**: the Warden's death is the curtain call. The **arena**
  closes around the fight when the Warden arrives (R41: a hard rim,
  0.75 × half-view-diagonal, centered on you — kiting ends, and the room
  stands through the waiting room until you descend), and the portal opens a
  fixed 260 px walk away from you — never on the corpse (R41: you kill the
  Warden at point-blank range; opening on it put the descent under your feet),
  always inside the rim. The clock stops and nothing spawns — a safe waiting
  room (no enemies: you cannot be hunted there, though glow keeps decaying,
  so dawdling costs your light). Walking in advances the depth, changes the
  world, and re-keys the rhythm envelope to the new act (12 s exhale, surge,
  the one mid-depth siege — b59.128: a short 2× rate wall of one tanky
  kind, not a one-frame batch — the Warden finale at 90 s). **The finale**
   (b59.103, player: "the game should end after defeating all themes, not
   keep going for ever"): the descent is FINITE — the 20 themed worlds are
   the campaign, and the last unseen Warden is the last Warden. Its death
   opens no new world: ONE gate, facing you, labelled THE SURFACE (the old
   infinite pickTheme fallback is cut). Walking in ends the run on the same
   end screen (stats, the run's name, the top five, the titles — a completed
   run is the best run) but the moment is a door opening UP, not a body
   falling: a warm-white flash (the red death flash stays reserved), a
   RISING chime (the inversion of the descent's sink: 220→880, then the
   chime climbs 880→1318→1760), and the route line ends "… → The Surface".
   "20 DIMENSIONS DEEP" counts the worlds descended; The Surface is the
   route's end, not a 21st dimension.
- **The cave breathes with the act** (b59.39): the music runs on the SAME
  rhythm envelope as the spawns — the bed loosens into the post-kill
  exhale (a low cave sigh arrives 0.5s after the bossdown boom — the
  payoff first, the breath after) and tightens
  again through the surge (pad level + brightness follow pressure,
  quiet 0.5 → surge 1.25 → hold 1.1 mapped to 0 → 1 → 0.8). The one
  mid-depth siege is HEARD in the floor before the wall closes (a low
  gathering rumble, one per depth). A thick field (24+ live enemies)
  thickens the melody — the bar's rhythm grid borrows the NEXT tier's
  pocket (same world seed, so the world's pocket holds; only the note
  count grows; the boss tier ignores it — the fight is tuned, not
  crowded). A death at point-blank — a body, or the Warden, on top of
  you — lands CLOSE: a body-on-body thud under the power-down (ranged
  kills keep the quiet power-down). Scope call (player): the overdrive
  audio state and the Deep's voice rework were ruled OUT of this build.
- **The open field is a torus around you** (b59.36, player device: "keep
   enemies within 2 screens of the player… if player is running away
   eventually it will be moved in front of the player"): a non-boss enemy
   drifting more than a screen-diagonal past the cell edge re-enters on the
   far side at the same offset — running away never empties the field, a
   lapped enemy comes back AROUND to in front of you. The Warden's arena
   room stays a room (the wrap stands down inside it), and the Warden itself
   is never wrapped. Spawn cap: 50 concurrent (b59.36 device; was 120
   headroom the interval floor never reached — measured 45-58).
- **Difficulty is depth-only** (b59.36, player device — "might be too
   steep", then on the curve: "remove the minutes term, just go off depth"):
   enemy HP = base × [1 + (depth−1) × 0.6], speed = 1 + (depth−1) × 0.06, dmg = 1 + (depth−1) × 0.3, spawn rate = 1 + (depth−1) × 0.0875 — b59.41, player: "Didn't I say to remove the minutes coefficient?" (it had only left the HP dial, so it's out of ALL of them now). No time creep — what you fight
   is a function of WHERE you are, not how long you've survived (the old
   0.45/min term let time outgrow depth: by ~15 min in, a slow player at d5
   was fighting d15 bodies without having descended). The old first-descent
   cliff (d2 = 2.2×) is 1.6×; d20 is 12.4×, was ~24×. The Warden keeps its
   own HP TABLE (b59.41, device — "Wardens 2, 3 and 4 die too quickly";
    b59.116 player — "the wardens feel a bit too easy"):
    d1 5000 / d2 10000 / d3 32000 / d4 68000 / d5 125000 / d6 187500 /
    d7 281250 / d8 421875, d9+ continues ×1.1 from the d8 value
    (wardenHp in director.js; d1-2 untouched — the FE b59.15 first gate
    stays the learnable one; d3-d5 are the b59.41 table ×2/×3/×5 — the
    player's 2×/4×/8× softened at the top so d4-d5 stay killable walls).
- **The Warden's threat dial** (b59.36, player device — "wardens don't feel
   like a threat, very easy to dodge"): the read window tightens and the
   arrival is faster — charge tell 0.7s → 0.55s at 520 → 560 px/s
   (`CFG.warden.chargeTelegraph` / `chargeSpeed`), shockwave tell 0.7 →
   0.55s and 16 → 20 dmg, contact dmg 22 → 26. The b59.27 fairness contract
   holds: the tell is visible from frame one and a reader clears the line
   (0.55s × 290 = 159px of crossing vs a 46px-wide line); the theme acts
   keep their own device-verified tells. **b59.114 (campaign Warden
   audit)**: the frame-1 tell became a NAMED rule — `CFG.warden.tellFloor`
   (0.35, the b59.112 strike grammar) is the minimum alpha a hazard
   telegraph's primary boundary must hold from windup frame one, read by
   the strike band and the shockwave rim (whose old 0.18 start was the
   last b59.112-pattern instance) and pinned in smoke Case V. The audit's
   other rulings: the Fork bites at the drawn red-hot tine zone (one
   shared config number, 1:1); the stillness lunge line draws its true
   448px; the whip swing cracks (its windup stops borrowing the Foundry's
   groan, 0.5s → 0.55s window); the shared room-rumble is retuned for the
   phone floor; the
   Corrupt Core gets its own heat-whine; spore-landing / carrier-burst /
   bleed-landing / sunsets-pool get their impact voices; the meteor mark
   converges to the true AoE edge; the 11 unclaimed twists stay
   inventory (no twist claim exists today — the signature owns the slot).
   **b59.116 — the enrage**: a fight clock runs on every Warden; past the
   mark (`CFG.warden.enrage { at: 70, restMul: 0.45, speedMul: 1.15,
   breakPer10, breakCap }` — b59.123: 80 → 70) it stops holding back:
   the inter-verb rest ×0.45 and — **b59.124 (device: "I saw it going
   white out i didnt really notice what the effect was doing")** — the
   TEMPO SURGE: the instant it goes white it ALSO chases ×1.15 (the
   mutual ramp's +15%/10s is imperceptible hit-to-hit, so the white-out
   needed a punch: "it goes all-in RIGHT NOW" on frame one, faster hunt
   + more attacks, the damage mirror riding underneath) and
   — **b59.123 (player: "the wardens attack should increase by the same
   amount to mirror the players attack being increased")** — its damage
   CLIMBS on the breakdown's own curve (the flat ×1.5 `dmgMul` step is
   retired): a dragging fight is a **mutual deathmatch**, both sides
   escalating on the same number, the multiplier carried through the
   phase-tier rescale and stamped on its shockwave. The cue is the body
   going WHITE-HOT (pixel-first, per the b59.115 rule); the rising growl
   embellishes. The ticking clock that keeps a tanky bar from being an
   unkillable wall — the pressure beat of a long fight. **b59.117 (FE act):
   the breakdown** — past the mark the Warden also takes growing damage
   (+15% per 10s over, capped at ×2.5): the enrage's "ticking clock" was
   mechanically unsupported (meaner, never more killable — a dragging fight
   had no convergence, a death sentence for a slow build), and the
   white-hot body now reads as angry AND cracking. Every dragging fight
   converges; a pure kiter still faces the meaner Warden. b59.123 made it
   mutual (above) — the breakdown is now the fight going all-in on both
   sides. **b59.123 — the flattened top** (device: "4 and 5 a bit too
   long, 6 even more, 7 and 8 2× too long"): the HP staircase's ×1.5 top
   (d6–d8) outpaced DPS growth (~×1.2/depth), so fight TIME climbed ~×1.25
   per depth; d6–d8 are now ×1.2 steps (150k / 180k / 216k) — fight time
   goes flat, and "each Warden is meatier" rides speed/damage/phases/verbs.
   b59.131 (device: "wardens at depth 5 and after still maybe 25% too
   much health"): d5+ drops a clean ×0.75 (93.75k / 112.5k / 135k /
   162k) — d1-4 untouched — and the ×1.1 continuation re-anchors off the
   new d8. b59.136 (device: "Wardens beyond 6 feel too easy? 8 was way
   to easy (like maybe needs 2x at least)"): the b59.131 cut overshot
   the top — the old ×1.1 continuation ran BELOW the player's DPS growth
   (~×1.2/depth), so fight time SHRANK with depth and the late game
   literally got easier. d1–d6 stand (no complaint there); the climb
   restarts where the melt returned: d7 ×1.6 (135k → 180k), d8 EXACTLY
   2× (162k → 324k — the player's own number); the ×1.1 continuation
   re-anchors off the new d8, so d9+ all double with it (d10 392k — the
   2nd deep-offer gate, d15 631k — the finale gate, d20 ≈ 1.02M).
   Enrage (b59.116) softens the raw number: longer fights drag past the
   70s mark, tighten the Warden's rest and climb its damage — "2× HP"
   reads as "a fight that fights back harder", not a 2× slog. b59.137
   (device: "I just beat the depth 14 in about 1 second so maybe slightly
   boost the scaling too" — on the OLD build, whose d14 was 287k): the
   continuation steepens ×1.1 → ×1.15 — it had been running below the
   build's DPS growth all along (the b59.123 estimate, made worse by the
   b59.134 companions' own guns), so fight time kept shrinking with
   depth. d1–d8 stand; the late curve re-anchors off the same d8:
   d14 574k → 749k, d15 631k → 851k (the finale gate), d20 1.02M →
   1.73M. b59.138 (device: "d8 warden has way too much health, the 2x is
   way overboard" — the player played the 324k): 2× was the player's
   lower-bound guess; the real feel landed between 162k (too easy) and
   324k (too much), so d8 settles at 1.5× (243k) and d7 stands (180k,
   unflagged). The ×1.15 continuation re-anchors off the new d8: the
   late curve above shifts with it (d14 ≈ 562k, d15 ≈ 646k — the finale
   gate, d20 ≈ 1.30M). b59.141 (player, on the pre-b59.136 run analysis):
   the continuation steepens ×1.15 → ×1.2 — the optimized build's
   Warden-DPS outgrew ×1.15 (the fight shrank ~20%/depth, d11+ one-shot),
   so the late curve re-anchors off the same d8 243k: d14 ≈ 726k, d15 ≈
   871k, d17 ≈ 1.25M, d20 ≈ 2.17M. It closes about half the DPS gap
   without touching the d8 anchor; the dial stays one number.
 - **The Warden's moving zones** (b59.37, player - "add some additional
   attacks the warden can do... a big telegraph AoE moves... then it
   explodes", "tune the time between attacks and the cooldowns", "some
   moves should be locked until certain phases"): three new BASE verbs
   (every Warden, not world-true), each a MOVING ZONE - the shape the old
   menu lacked (everything before was instant, a line, or a ring that
   appears where you are). The **Drop** (b59.41, player — "I don’t like the slab — I would
    rather it just appear under you and give you some time to move out";
    and the later version it drops in quick succession): a scorch disc
    materializes UNDER YOUR FEET with a pie-clock fuse (2.0s — the answer
    is to walk out of it), flares white-hot 0.5s, and DETONATES (1.8× the
    tier dmg, one hit). From phase 3 (the "desperate" tier) it drops 3 in
    QUICK SUCCESSION. b59.131 (device: "all the sweeps end up on top of
    each other — spread them out more, each one should only just touch
    the last and walk towards the player"): the discs no longer stack —
    the first still lands under the feet, and each next lands ONE
    DIAMETER from the last (just touching), walking toward where the
    player IS when it falls; standing on the last falls back to the
    Warden→player line locked at the cast (the chain walks past you),
    and the arena rim clamps the chain. The cave remembers, and you can
    only leave one at a time. The **Field**: five zones scattered across the arena, each
   with its own pie-clock countdown; the one nearest you ticks out first -
   triage, not escape. The **Echo**: a normal charge (0.7s tell) that PLANTS
   its path - four zones stay on the lunge line and pop staggered after it
   ends; crossing is fine, lingering is the tax. **Phase-locked** so the
   fight earns them one threat at a time (the b59.15 learnability contract
   held in full - no new move in the phase-0 read): drop at phase 1 ("it
   commits"), field at phase 2 ("it hunts"), echo at phase 3 ("it is
   desperate"). 1-phase Wardens (d1-3) play byte-identical to b59.36;
   4-phase Wardens (d10+) climb the whole ladder. **The rhythm dials**: the
   inter-verb rest is one knob (CFG.warden.rest 1.1-1.9s x phase tempo - b59.41 device: the fight pressed
    too gently between attacks, -30% tighter; the per-verb cooldowns below
    are unchanged, so the tells keep their cadence
   the old scattered 1.4/1.5/1.6/1.8/2.0 taste ranges were unified at
    1.6-2.6 in b59.37), and
   every verb sits OUT of the pool for its own cooldown after it fires
   (CFG.warden.cooldowns - the big zones sit out longest: drop 6s, field
   7s, echo 5s, seam 6.5s, pursuit 5.5s, heart 7.5s, vs charge 2.5s): the Warden cannot repeat itself, and a
   fully-cooling pool clears and rolls full (a frozen boss reads as a bug).
- **Warden's room-verbs** (b59.41, player device — "a lot of the warden
   attacks rely on the player being nearby... usually the player is kiting
   the warden staying at maximum range"): the Warden out-sprints 2.8×
   beyond the player's aim range, so a kiter stalls in a ~900-1100px band
   where center/around-the-warden moves whiff. Two base verbs answer it,
   each landing from ANYWHERE in the arena on a different decision axis:
   the **Seam** (phase 1, cd 6.5s) — a full-arena line locks THROUGH your
   position, perpendicular to the room-center→you axis; the answer is the
   radial cross (1.0s dashed tell, 0.35s white-hot burn, one hit); the
   **Hunters** (phase 1, cd 5.5s) — two slow homing orbs (195 vs your
   290; they TURN, 6s life, the arena rim is the wall). b59.142
   (player, on the test/pursuit.html capture: "I've only ever seen it
   do 2. 2 is fine, but it should be on purpose"): n 3 → 2 BY DESIGN —
   the capture caught why the player had only ever seen two: the cast
   window (0.6 + stagger×(n−1)) ended on the SAME frame the last hunter
   was due, and float drift (inexact 1/60; stateT 1.3 vs pursuitT
   0.6/0.35 — two subtraction histories) flipped the state to chase one
   frame early, silently dropping the final hunter (deterministic smoke
   Y pin at dt=1/60: pursuitLeft ended at 1). The verb the player
   actually experienced was always two hunters; the number now matches
   the experience. The cast window carries one stagger of margin
   (0.6 + stagger×n) so the count is exact for any n. b59.143
   (player: "instead of spawning both chasers in front of the warden we
   do one to the left and one to the right (still spaced out in time) it
   might make the players dodging more interesting"): the hunters
   FLANK — each exits ±flank (1.1 rad ≈ 63°) from the Warden→you axis,
   opposite sides, lead side random per cast, the 0.35s stagger kept:
   two arcs arriving from opposite directions instead of one converging
   column; they still home (2.4 rad/s) so the flank is the early read
   and the axis is where they converge. b59.133
   (player: "kill the wardens homing attack projectiles on warden
   death"): the hunters die with their Warden — the boss-death block
   kills every live orb on the killing blow (a projectile that
   outlives its author breaks the release beat: the field became
   light, the room is yours again). (b59.82: the **Heartbeat**
   — the phase-2 center mega-ring — is CUT: it was a second "ring
   crosses the room" beside the shockwave, and the endgame keeps one
   wave.) Phase-0 untouched (the b59.15 learnability contract);
   the world signature moves still outrank them on cooldown, so each
   world's identity move stays the fight's heartbeat.
 - **Warden phase spine** (R59.19, player directive — "wardens should feel
  different at different depth levels (getting harder), with different
  phases depending on health left; late wardens have more phases to pick
  from and are more powerful"): the fight is split into HP bands — the
  deeper you go, the MORE bands (d1: one, the learnable first gate;
  d2-6: two — b59.42, player: "the wardens be phase 0 and 1 starting at the
   2nd warden", so every fight after the first crosses a threshold (50%)
   and EARNS the world signature + the phase-1 room-verbs; d7-9: three;
   d10+: four). Each band threshold the Warden
  crosses (for a 4-phase Warden: 75/50/25 — the existing beat marks)
  drops it into a hotter phase: the between-verb tempo tightens
  (×0.85 / ×0.72 / ×0.58), its damage and speed step up off the fight's
  BASE — never off a shifted stat (+12 / +25 / +40% damage, +5 / +8 /
  +12% speed) — and it takes a visible breath (~0.9 s at half speed):
  the pressure/release hinge of the fight. b59.117 (device: "the screen
  flash + sound on phase change feels like being damaged"): the shift's
  screen flash and glitch voice are GONE (a full red tint reads as player
  damage; red is the hazard/low-HP channel) — the shift now reads as the
  Warden's own body flaring WHITE-HOT for a beat (the phase pulse, the
  phase-heat language). The STANDING phase read: the Warden's red halo
  (whisper at phase 0 → full at phase 3 — b59.121; b59.130, device: it
  used to ride the body's skin/heat colour and glowed WHITE on the light
  skins, so the ring now keeps the Warden's hazard RED at every phase in
  every world) + the boss bar's BLACK notch per threshold (b59.130,
  device: "the notches hard to see" — a black cut in the red fill,
  visible only while the HP still covers it). The 75/50/25 weight beat
  keeps its
  freeze + shake but loses its flash. Phase 0 is byte-identical to
  the pre-R59.19 Warden, so early gates stay learnable; a late Warden is
  longer (more thresholds to read) and more powerful (its final phase
  hits +40% and hunts 42% faster) — and (b59.84) the BASE VERBS SCALE: the summon's call converts (motes → spitters → husks as the Warden breaks) and the radial burst becomes a volley of up to four rotating rings, each reaching further (the dial = WHEN, the weight = HOW OFTEN, this = HOW HARD). Theme verb accents (`tune.verbs`) are
  orthogonal and stack on top.
- **Warden theme acts** (R59.20, the "different in different themes" half
  of the directive; b59.38: every world owns a NAMED VERB): a world owns
  ACTS — behaviours its Warden alone has, keyed to the phase spine. Data
  lives in the world's `tune`: `acts: { <minPhase>: { verb: '<name>' } }`.
  The TWIST variant (a phase recolour of a shared verb — "the same move
  with a different look") is RETIRED (b59.38, player: replace the subtle
  ones with something truly unique): all twenty worlds now own named
  verbs with their own state in the Warden's machine; the eleven old
  twist implementations stay in the code dormant (their claims swapped
  to the verbs). The claim phase fits the depth-band phase budget (a
  d4-6 world is 2-phase and never claims phase 2+). **Phase 0 is a
  legal claim for the three 1-phase Wardens only** (neon/ember/frost,
  d1-3): their signature is the world's only chance to introduce itself,
  and opening with a known tell plus one new rule is learnable AND
  world-true — the b59.15 contract (a new move is never part of the
  phase-0 read) is overridden by the player's "peppered in" directive
  for these three (FE ruling, b59.38). **The weighted chase roll**
  (b59.38, player: "the warden always uses the move available with the
  highest cooldown" — b59.131 refined, player: "add randomness: warden
  looks at all attacks off cooldown, select a random one but weight
  proportionally to cooldown"): every act has a cooldown
  (CFG.warden.cooldowns), and the chase roll is ONE weighted draw over
  the WHOLE off-cooldown pool, weight ∝ the verb's OWN cooldown (× the
  world accent). wardenSignature (a pure function of the phase-allowed
  pool) is still the highest-cooldown verb the phase allows — it is no
  longer a guaranteed lead, simply the HEAVIEST weight: the world's
  move is the fight's HEARTBEAT by probability, not by rule. Signatures
  cost 8-10s, the base zone verbs 5-7s — so the big beat still dominates
  the cadence (a ~8-10s heartbeat, smaller moves between), but the
  fillers are no longer filler by default: the metronome is broken, the
  rhythm keeps. The twenty
  (world — verb — phase):
   - neon UNRAVEL (p0) — three phantom segments hold three locked lines,
     three staggered darts (answer: leave the lines).
   - ember SUNSETS (p0) — the lunge's impact point becomes a lingering
     molten pool (answer: don't stand on the impact point). b59.132
     (device: "it places a tiny damage that disappeared very quickly,
     no difficulty"): the pool is the world's big move — 260px wide
     (was 140px), 5.5s (was 3.2 — it lingers ~1.7 verb cycles, the sun
     doesn't come back up while the Warden works the room), 1.6× the
     tier burn (was 1.2×). The lunge is still the tell; the pool is
     the tax — standing on it is a choice with a price.
   - frost STILLNESS (p0) — the whole swarm FREEZES 2.0s, the floor
     turns to ICE (grip goes: you glide, you overshoot), then a fast
     1.6× lunge onto the rink (answer: use the calm, dodge the fast
     lunge). b59.135 (device: "the ice floor should also double the
     player's normal movement speed to really make it felt"): on the
     ice your NORMAL top speed is 2× (new `iceSpeed`) — the rink is
     fast as well as slippery; the dash keeps its own committed
     speed (same grammar as the grip).
   - abyss CLOAK (p1) — untargetable 0.8s fade (the Warden vanishes
      COMPLETELY); the angler's lure burrows as one soft white orb from
      the vanish point to the surfacing spot, leaving a dashed seam
      (b59.89: the b59.86 countdown ring is cut), reappears BEHIND the
     player, 10-shot sting radial (answer: leave the centre / dash).
   - inkwell BLEED (p1) — an aim-locked blot that SLOWSLY SPREADS
     40-110px over 2.5s and burns where it reaches (answer: move off the
     growing edge).
   - candy PINBALL (p1) — three gumdrop balls ricochet off the arena
     wall for 3.5s (answer: weave the traffic).
   - pantry FORK (p1) — b59.129: no pre-telegraph — the Warden STOPS
     (0.5s, the read), a giant steel fork surfaces at the rim on the
     kitchen side and crosses the WHOLE arena tines-first at 220px/s
     (slower than the walk: the steel IS the tell) until it exits the
     far rim and is gone; the Warden attacks on while it crosses, and
     the 8s heartbeat starts when the fork despawns; three shots stop
     it mid-crossing; a scraped groove marks the lane it traveled
     (answer: step off the lane, or spend the bullets).
   - desert WHIP (p1) — a 120° crescent (r200) around the boss's OWN
     body, 0.5s windup aimed at you, one 180° swing (answer: the ONLY
     verb that punishes being NEAR — stay away when the tail rises).
   - garden NEST (p2) — a marked spot sprouts a real SHOOTABLE body that
     hatches 3 bugs every 1.5s, withers after 4 hatches or when broken
     (answer: shoot the nest).
   - myth GAZE (p2) — a 0.7s locked line, a bolt down it that ROOTS the
     player 0.8s on hit (answer: step off the line; dash breaks it).
   - numbers CHALK (p2) — a chalk circle (150-25px over 1.4s) locks on
     you and detonates at 1.6× (answer: walk out of it). b59.131
     (device: "unremarkable, just looks like another AoE"): the circle
     is now SCRIBBLED, not drawn — two hand-drawn wobbly passes (a
     student circling a term twice), a faint dust fill, chalk specks,
     and the × where the math detonates. The form is the fix (R44): a
     smooth ring reads as "another AoE", a scrawl reads as chalk on a
     board.
   - microbe CARRIER (p2) — marks the nearest swarm cell (it visibly
     SWELLS 1.0s); shoot it and the move fizzles, left alone it bursts
     into a puff + 6 darts (answer: shoot the swollen cell).
   - storm STRIKE (p2) — the channel through your LAST position, the
     first verb that rewards position history (R59.20: the white-blue
     CHARGING sky in the final 0.3s, the campaign's lightning moment).
   - ocean BALL (p1) — the leviathan CALLS THE SHOAL: a ring of sardines
     closes on your centre; the fish's inward motion is the clock
     (b59.26).
   - mecha STOMP (p1) — the foundry SLAMS: ghost line, lift, the burning
     crack that STAYS (b59.27).
   - swamp SPORE (p1) — the heron DROPS THE BOG-SPORE: a slow heavy
     blob that bursts on landing (the read is a SLOW heavy thing
     coming).
   - circuit OVERCLOCK (p1) — the trace's data burst: more, smaller,
     faster chips (R59.28).
   - space METEOR (p1) — the comets' streak fall: small, fast streaks
     across the sky (R59.28).
   - starlight WELL (p2) — THE STAR FALLS: an invisible pull field that
     bends everything in it (b59.25, at phase 2 — the hardest read in
     the batch, so it's earned). b59.115 (player: audio is embellishment,
     never THE cue — many play sound-off): the tell's frame one used to
     be audio-only (the rumble, while the visual lead ramped in from
     zero) — the star's visual lead (swell + red-shift + corona quiet +
     ripples) now holds the frame-1 floor from windup frame one
     (render-side; the pull itself still ramps in). b59.139 (device:
     "I stood still and it did nothing ... it should cover full arena,
     and it should keep attacking while it's doing it (just not start
     the moves cooldown till it stops)"): the fixed 460px circle was a
     hole in the room — the arena runs ~493 wide and the star sits
     wherever the fight left it, so the far side was often outside the
     well entirely. The reach is now the WHOLE ROOM: 2× the arena
     radius (rim-to-rim from any star position), with the falloff
     flattened to 40% at the far rim (standing still is never safe
     anywhere; holding the stick straight away still always wins,
     200 < 290, in all three pull sites — player, stray shots, motes).
     The 9s cooldown now arms when the collapse ENDS, not at the cast
     (the fork's despawn-arming grammar): the verb's 4.3s no longer
     pre-burns it, so the star sits up longer per cycle.
   - crystal AEGIS (p2) — the geode RAISES THE FACET WARD: a shootable
     ring; the burst is the payoff on the drop (b59.28).
- **The brightness doctrine** (R41 dim-deficit, superseded by the R48
  player directive — light is pure power): there is no dim, so there is no
  deficit to game. Every glow-keyed card rewards being BRIGHT (60+):
  Blinding Pass (the old Hollow Light — while BRIGHT your dash cuts 40%
  wider for 1.5× harder), Lantern (above 60, banked light pushes the swarm
  back), First Light (crossing into BRIGHT fires a flare that scatters
  nearby creatures — a 2.5 s anti-flap floor keeps the 60 line from being a
  machine gun), Bright Fever (while BRIGHT, +15% pulse rate per
  level). Gilded Feast (the old Black Feast, re-cut FE b48: it paid you to
  be dark in a bright-is-power economy) is the sustain card — while BRIGHT,
  every kill refunded 3 extra glow: the state that feeds the state. (b59.100:
   RETIRED — the card left the pool; the meter's kill lane is Glow
   Capacitor's alone.) Flare
  Dash burns 20 (FE b48: 30 ejected a stashed player out of BRIGHT —
  spending from the bank now keeps you lit). The Warden's death re-lights
  the cave for free (the
  clearField motes already carry the +1 glow every mote does, at double
  value; b59.42: rendered as NORMAL motes now — the white relight paint
   read as "what is that?") — the climax pays in the game's own currency.
- **Run texture** (R40/41): a world never repeats the depth after next
  (A-B-A reads as a loop, not a descent), and Frost never follows Neon
  (both cool-dark caves read as the same place side by side).
- **World themes — the 20-world campaign** (R39+, campaign goal: ~20
  vastly different places: garden/bugs, numbers/Greek-letters, desert,
  microbe, ant-at-a-picnic, space, …): the skin registry (render.js) is a
  parameter table, not a re-implementation — every draw path reads identity
  from the active skin and falls back to the neon defaults, so behavior is
  byte-identical across worlds; only the surface changes. **Shape work is
  the ship gate** (R41, player playtest: palette-only read as "glowy blobs
  in another colour"): every world gets its own silhouettes (mob swarm
  first — it fills the screen — then Warden, player, projectiles, pickups)
  and its own visible ground/wall treatment. **The environment must be a
  visible place** (R41: the player reported the background invisible twice —
  the old "≤ ~9 ΔL whisper budget" is dead; the gate is naming the place in
  5 seconds on the player's phone, and the cave bases, wall, dust, beats and
  vignette all budget to that read). A standing **universal legibility
  grammar** (enemy / your projectile / pickup / the descent) must survive
  any art direction — the one constraint creativity may not break. Hazard cues stay universal: the Warden's
  telegraph, charge line, shockwave, and blind orbit keep their red safety
  language in every world (legibility floors, QA-verified); only the body
  art wears the skin. Each world also carries a **signature beat** — one
  background motion that belongs to it and does nothing for gameplay
  (Ember's rising embers, Frost's falling glint shards, the Abyss's sinking
  plankton + 12s deep pulse, Inkwell's drifting ink wisps; the neon cave has
  none, it's the reference). A world that can't show its beat in a 10-second
  arrival is a costume change, not a place (FE's ship gate). **Form is a
  first-class axis of variety** (R42, player directive: "avoid all themes
  looking like glowy blobs — some should be different shapes or actual
  objects"): the first five worlds all read as glowing silhouettes on a
  dark field, which at a distance is "the same glow in a new colour". The
  campaign must mix *material languages* — glow (neon/abyss), pattern
  (inkwell/frost), and solid objects (recognizable things: candy, stars,
  circuit traces, mushrooms, gears…) drawn with edges and fill, minimal
  halo. No batch of worlds may ship where every entry is a recoloured glow.
  **Grounds must not tile visibly** (R44, player directive: "a very obvious
  tile repeated look… unless the pattern very clearly lines up so you don't
  notice the tiling, like the desert zigzag pattern"): a ground layer fails
  if the eye can lock a repeat period — no even spacing of content (rows /
  objects / patches), no N×N fields of blobs, and centre-symmetric bakes
  are flip-proof (a mirrored band is the same band) so they must pass as a
  NATURAL repetition instead. Exempt: patterns where regularity is the
  subject (dune arcs, waves, checkered cloth, marble slabs, greek key,
  growth rings). Passing tools: irregular layout (variable spacing / width
  / size — the blackboard's rows), the per-cell flip (objects land at
  different positions per cell), oversized tiles wider than the phone
  viewport (no horizontal repeat), aperiodic noise. The check runs on
  every theme — old and new — at creation and at every full re-shoot
  (coordinator frame review + the FE's per-world question: "can you lock
  a repeat period on this ground?").
  **Every world is a job description** (R42, player directive: "make sure
  they are all extremely unique and compelling" — e.g. "a theme where the
  player is a fish avoiding sharks, so enemies get bigger and fewer"):
  before a world's art starts it must answer three questions — (1) **who are
  you here?** the player wears the world's identity as a real shape (frost's
  worm is crystalline, the ocean's worm is a *fish* — the 3-segment body
  reads as head + tail); (2) **what hunts you?** the swarm and the Warden
  are the world's creatures (sardines + a great white, gummy bears + a
  lollipop, …), each with its own silhouette; (3) **how does the feel
  change?** a world may carry a small **tuning block** —
  `tune: { spawn: 0.7, scale: 1.3 }` in its env table — that adjusts spawn
  density / creature scale so bigger or slower creatures stay balanced;
  (b59.140) `rScale` additionally sets the WARDEN's contact radius to its
  drawn body — radius only, the boss's visible mass (the swarm keeps
  `scale`, HP/speed untouched) — so the 1:1 rule holds by construction
  (player-authorized exception to the byte-identical sim: the *rules* stay
  identical, the knob is data, and Case N smoke-gates its range so a
  tuning block can't quietly break balance). The roster now names the
  player's **OCEAN** world: you are a fish, the swarm is the school, the
  Warden is the great white — bigger, slower, fewer.
   **The 20-world roster** (b41 shipped 8: neon, ember, frost, abyss, inkwell,
   candy, starlight, circuit). The remaining 12 are batched 4 per build, each
   with a distinct FORM (material language), not just a palette — the R42
   directive: no batch may ship where every entry is a recoloured glow.
   b43: **ocean** (solid-aquatic — THE FISH / sardine school / THE GREAT
   WHITE; the first `tune:` consumer, `spawn 0.7 scale 1.4`), **garden**
   (solid-organic — THE LADYBUG / aphid crawl / THE HORNET), **myth**
   (solid-classical — THE HERO, a spear-bearing figure in gold+marble /
   shadow harpies / THE GORGON), **pantry** (solid-domestic — THE ANT at a
   picnic / crumb swarm / THE SPOON). b44: **numbers** (typographic — Σ /
   drifting digits / THE OROBOROS ∞; b59.117: the OROBOROS draws ×2 —
   the player's "twice as big" call, the b59.49 scorpion precedent:
   draw-only, hitbox and the fight stand), **desert** (solid-arid — THE LIZARD /
   peppergrass beetles / THE SCORPION), **microbe** (solid-petri — THE
   CILLIATE / bacteria rods / THE PHAGE), **space** (celestial-glow — THE
   MOON / the asteroid belt / THE RED GIANT; distinct from starlight's
   constellations — this is a solar system, not a night sky). R44 ruling: the
   roster originally said THE COMET, but starlight already wears the comet —
   two comet players fail the variety audit, so space is the moon that orbits
   it. b45: **storm**
   (pattern-weather — THE WISP / rain streaks / THE THUNDERBIRD), **swamp**
   (glow+object — THE FIREFLY / midge swarm / THE HERON), **crystal**
   (pattern-faceted — THE SHARD / prism motes / THE GEM CORE), **mecha**
   (solid-industrial — THE GEARBOT / nuts & bolts / THE PILLAR MACHINE).
   Material-language mix across the 20: glow (neon, abyss, space), pattern
   (frost, inkwell, numbers, storm, crystal), solid-object (candy, starlight,
   circuit, ocean, garden, myth, pantry, desert, microbe, swamp, mecha; ember
   reads as warm-glow). Every entry names its player, swarm, and Warden
   silhouette — that triad is the ship gate.
- **Beacon**: a rolling kill-streak (kills within 2.6 s) swells your glow and
  grants up to +50% damage; any hit breaks it. Good play should feel like power.
- **Dash** is a pure phase — i-frames + a body-check push, no damage
  (b59.127, player: the base 1.5× contact hit is retired; the dash's teeth
  are card-owned — Flare Dash's flare, Nova Step's detonation, the Deadly
  Edge and Ember Dash apexes, and Deep Slam's 50/50 exchange).
- **The Deck** (b59.31): 38 mutation cards, all available from run 1 (R36
  removed the Lumen gate that had locked 13 of them — the "always the same
  cards" report was the 5-card starter pool, not broken RNG). Level-up
  offers 3; a card you already own rolls at 1.5×, so a build leans toward
  coherence without railroading. Several cards invert the rules (the glow
  economy, the kill as a beat, death as a resource) rather than scale
  stats — the fork is the fun. Radiance pads a roll when most paths are
  maxed.
- **The passive tier** (b59.31, player directive): the pure-stat lanes —
  fire rate (Rapid Pulse), move speed (Swift Stride), HP (Chitin), mote
  reach (Mote Call, at half step: +20px), and dash cooldown (Coolant) —
  are **passive cards: max 5, no branch**. Same per-level step as before,
  but the ceiling is 5 and there is no apex ceremony: a safe pick you can
  max in five, that never commits. The cap is the power cut (FE/QA probe:
  halving the steps broke the mid-run pressure curve). The max-10 branched
  tier is for identities, not stat bumps. **The dash cooldown doubled this
  build** (0.9 s → 1.8 s base): the dash is a committed verb, and five
  levels of Coolant (−10% each, additive, of the base) buy the classic
  0.9 s back — so the cooldown is an investment, not a freebie.
- **Projectiles**: speed, size, damage, pierce, lifetime.
- **Every active card runs to level 8, and level 8 is a BRANCH** (b59.31,
  player directive; b59.96: ceiling 10 → 8, "don't change any numbers" —
  the per-level steps and apex choices are untouched). Levels 1–7 are the
  card's normal scaling. The 8th pick does not apply an 8th increment —
  it opens the **apex screen** (mode `apex`, the EVOLVE frame renamed
  ASCEND): three mutually-exclusive upgrades for that one card, each
  designed for SYNERGY with the other cards (a dash build reads differently
  from a kiting build from an OVERDRIVE build). Picking one IS the
  level-8 upgrade: the card maxes, leaves the pool, and the level-up chain
  resumes. 30 active cards × 3 =
  90 designed apexes (b59.97: 33 → 31 actives; b59.100: Gilded Feast retired
  → 30); the sim keys each one on its id (`game.apexChosen[cardId]`). The
  seven passive cards have no branch (b59.97: the XP lane and the
  mote-heal lane joined the tier).
  The deep's ten cards are max-1 rule-inversions, never in the pool
  (b59.31 grew the deep from three to nine, b59.32 added Simulacrum;
  b59.116: the offer speaks at the descent gates — depths 5 / 10 / 15).
  The ASCEND screen says the permanence out loud, beats in
  with the deep's dark breath, and dims an apex whose partner card you
  don't own yet ("needs {Card}") — a dependency trap becomes an informed
  choice (FE convergence).
- **The card text is universal** (b59.31, player directive): the themed
  NAME is the only per-world bit (js/flavor.js); the body text is the SAME
  in every world and states what the card DOES mechanically — "+30% shot
  damage", "Dash cooldown −15%", "Shots apply a burn: 4 damage/s per level" — never assuming the
  player knows the card from its title. The old per-world `desc` fields
  are retired.
- **Mutations** (37 — b59.97: 2 lanes went passive; b59.100: Gilded Feast
  retired; b59.134: +Friend +Moons, −Second Wind; b59.136: −Gravity
  Well): the core stat lanes (damage, fire rate,
  +projectile, pierce, projectile size, max HP, Sap (b59.41: +1 HP per
   MOTE collected, per level; b59.93: flat per mote, value-independent; b59.97: passive, max 5, no branch; the rework of the old lifesteal, which the
   device called "way too powerful"); crit, homing
  bolts, aoe-on-kill, thorns) — the novel mechanics (Flare Dash, Slow
  Time, Scorch, Ward, Fever, Delayed Fuse,
  Chain Arc, Boomerang, Slipstream, Long Shot, Finisher,
  Friend (b59.134 — the roaming friend you can lose; b59.144: free roam
  with the leash, the flee, the dash-carriage, the 600 snap-back), Moons
  (b59.134 — the biting ring; b59.144: 4× at a 300 orbit, the FE fold's
  shove gone, Spike Ring re-homed to 2× bite); Second Wind retired
  b59.134, Gravity Well
  retired b59.136 (device: "Don't like gravity well mutation, remove" —
  the corpse-well was terrain made without deciding to make it; its
  placed-hazard job lives on in Seismic's Faultline apex) —
  and the b59.31 expansion: Executioner (crit power: crit damage),
  Ablative Plating (damage reduction), Knowledge Hoard (meta: XP), Glow
  Capacitor (meter fuel: glow per kill), Repulsor Rounds (control: shot
  knockback), Kill Momentum (rhythm: damage per kill-streak stack),
  Seismic Dash (the dash as ground control: a shock wave of damage + slow
  at your feet), Bloodfurnace (HP as a fuel gauge: below half HP, damage
  scales with how low you are), and Long Dash (b59.112, ex-Blade Dash —
  the dash as a commitment to distance: +15%/level duration = farther
  travel, i-frames last the whole dash — the old Swift Phase's cooldown
  lane moved to the Coolant passive). Mote Call,
  Swift Stride, and Coolant are the passive-tier stat lanes. b59.44 (player: "I don't like either of these cards" — rejected both first drafts, picked two from a nine-option menu): Slow Time is replaced by Overload (the BIG-SWING lane — every 9th shot becomes a beam through the whole arena, 3× shot damage, when you can pay 20 drive (−1/level); broke, it fires plain) and Slow Mending by Presence (the PROXIMITY lane — creatures within 140px take +12%/level from you, Warden included: standing close is the cost). Hyper
  Rounds is retired (FE cut: shot speed is unfeelable in an auto-aim
  game). Full spec + all 99 apexes: `docs/design-cards.md`.
- **Card flavor** (R41, b59.31): every card speaks the world's vocabulary.
  The same 37 effects, the same math — but the card you're offered in the
  Ember world is "Molten Core", in the Frost world "Glacier Vein"
  (js/flavor.js; the neon cave IS the base vocabulary, so it has no
  table). Content-only: the sim never reads it, the UI falls back to the
  base names, and Case I gates completeness (every set covers all 37 +
  Radiance, references no ghost ids, actually renames, ≤ 20 chars).
  Scaling to 20 worlds = adding a row, not code.
- **The Deep's Offer** (b59.116, player: **the descent gates** — on
  descending into depth 5, 10 and 15, three fixed predictable moments;
  replaces b59.31's every-4th-Warden-kill recurrence): a
  0.7 s dark breath, a new SFX, and **three of the not-yet-held deep cards**
  (never in the level-up pool) + a decline slot. Eleven cards total (b59.32
  added the tenth — Simulacrum; b59.33 the eleventh — Afterstep); a taken card leaves the pool, and when all
  eleven are held the deep falls silent. The finale guard carries over:
  the last unseen world's Warden is the deep's last word — no offer
  interrupts the campaign's final exhale.
  The deep is the run's slow meta-curve.
  - **Wadded Shot ❂** (b59.112 — replaces Nova Crown; the player cut the
    nova, which replaced your gun) — the gun STAYS, and the salvo FUSES:
    every shot fires a single round carrying 2× the SUM of all its shots'
    damage (the Split fan + the Seekers, Hunter's double included) at the
    SUM of their sizes. Nothing is voided — damage cards, Kill Momentum,
    OVERDRIVE, the beacon, crit, pierce all ride the round; more shots = a
    bigger, harder round (the one-true-shot identity: max Split + Seeker
    = a single monster aimed at the Warden). The Overload beam is its own
    weapon — the 9th shot still beamed.
  - **Remembered ∞** — at 0 hp with drive ≥ 20 (3×/run): you shatter instead
    of dying — burn all your drive, be absent 4 s (the world runs around the
    absence), re-form where you shattered at half HP + 3 s invuln. b59.134
    (player: "the once-per-run revive seems weird and conflicts with the
    revive depth card, remove" — FE concurs): Last Light / Second Wind is
    RETIRED — the gate is now simply Remembered (20+) → death. A revive
    that fires off an UNMANAGED meter is a coin flip on the death frame,
    and the old gate order (50+ before 20+) let it silently preempt
    Remembered most of the time; the only second chance is the one the
    run EARNED at a gate. Motes still collect
    while absent (the corpse's magnet keeps working — same pattern as
    level-up/deep pauses).
  - **Undying Drive ◈** (Hard Light) — the drive never fades; kills feed it
    +2 (instead of +8). The meter stops being a clock and becomes a ledger:
    bank it, spend it (Flare Dash, Friend, the shatter).
  - **Nova Step ➤** (b59.31, player) — your dash *detonates*: everything
    within 200 px is struck for 6× your shot damage, knocked back hard,
    once per dash. The dash cooldown is the rate limit, skill is the aim —
    the game's purest skill verb becomes the ultimate.
  - **Deadfall ❊** (b59.31) — every creature you kill DETONATES: 2× your
    shot strikes everything within 80 px. Kills become ammo; Split /
    Detonnator / Finisher chains cascade into board-clearing novas.
  - **Relentless ⌗** (b59.31) — your kill-streak beacon never goes out:
    neither the timer nor a hit breaks it. The game's core verb (the kill
    chain) made permanent — the rhythm build's capstone.
  - **War Drum ⚑** (b59.31) — while a Warden lives: +50% damage, +25% move
    speed. Thematically locked to the Warden-kill trigger; every boss fight
    becomes a surge instead of a tax.
  - **Death Throes †** (b59.31) — below 10% HP: +100% damage, +30% fire
    rate. The Bleeder cluster's (Furnace / Thirst / Molten) final spike,
    with Remembered as the safety net.
  - **Trickster's Bargain ☯** (b59.31, player idea) — the world runs on half
    a soul: every creature's HP halves (future Wardens included), and so
    does yours. Ratio-based cards read the wounded world harder; the price
    is a shorter fuse. b59.131 (player: "also half the efficacy of all
    health increases (already taken and future)"): the bargain now also
    halves the EFFICACY of max-HP growth — the pool's collected gains
    (Chitin tracks them in `hpGain`) fold to half on the pick, and every
    future Chitin pick runs at half rate. The wounded world runs on half
    a soul, including your growth. b59.132 (device: "the half-life deep
    card + simulacrum doesn't give each simulacrum half health as it
    should"): the fold and the soul-half act on the WHOLE pool — main +
    echo together — and re-split evenly (the echo tracks its own share
    of the collected gains, set at the split); the b59.131 main-only
    fold left the echo carrying the folded-away growth (35/45, not
    35/35). The two picks are order-independent.
  - **Simulacrum ⧉** (b59.32, player) — *you are two.* A second body stands
    beside you at a fixed offset: the max-HP pool splits on the pick (total
    preserved), each body has its own trigger — the second body aims at its OWN
    nearest threat while you aim yours (roughly double fire rate) — and its
    own wounds (a hit lands on the body it threatens; i-frames are
    per-body). When a body falls, the survivor carries on as *you*, keeping its own pool
    (a body lost is toughness lost, player call: keep the half). Both fall → the run ends (Remembered still gates the
    last body; b59.134: Last Light retired). The shared Ward shield answers for both (the pop i-frames
    both); the dash phases both; the beacon is shared by design (a hit on
    either body breaks the streak — one build, one run). The Bargain
    reaches the second body too. b59.33 (player reframe, "both equally real"): the pair is the SAME warm
    gold (the card's mint is now event identity only — the shatter burst +
    the screen flash), 112px apart (b59.32's 60 let the glow bloom bridge
    the gap on phone; 112 leaves a clear meadow gap), the camera CENTERS ON
    THE GAP MIDPOINT (neither body is "the" player the view follows — each
    sits equidistant either side of centre; when one falls the view
    re-centers on the survivor), and the HP bar SPLITS IN TWO — the left
    half is the left body, the right half the right, both the same red
    (equally real, no "real" vs "echo"); the wounded half flashes white on
    the frames its pool paid.
  - **Afterstep ≫** (b59.33, player) — the dash echoes: for 1 second after
    you dash you can dash AGAIN — a free second phase. The cooldown runs
    normally during the window (skipping it costs nothing — the card is
    never worse than not having it); chaining it restarts the cooldown. One
    follow-up per dash (the window opens when the burst ends; the chain
    consumes it — no infinite chaining). Chaining needs a FRESH press — a
    held key or a single tap never auto-chains (b59.35, QA MAJOR: one 180 ms
    touch tap would otherwise double-dash at 60/90/120 Hz). It's a full dash
    (i-frames, wake, seismic, flare, nova, bomb all inherited) and works with
    both Simulacrum bodies; the window also clears if the body that armed it
    falls (no inherited free chain on promotion). HUD (b59.34/35, player —
    no labeled PHASE bar): the dash pad itself wears a ring that TICKS DOWN —
    full the moment a dash lands, burning to empty; warm gold while the
    window is open (the ring is the 1.0 s deadline of the free dash), cyan
    for the normal cooldown, empty when ready — and the moment the ring
    empties the pad does a one-beat warm-gold pulse, so "ready" is a signal,
    not an absence (b59.35 FE).
  - **Deep Slam ⚔** (b59.127, player) — the dash's price: the dash's
    i-frames become a 50/50 exchange — while dashing you take half of body
    contact, and the creature you touch takes the other half. Shots and
    zones still can't touch a dashing body (only bodies bite, and the bite
    is split). The Warden dive is the set piece: its body number (12 base,
    +0.2/depth, ×2.5 breakdown ramp) makes the dive a quarter-pool bid for
    a full shot — and the knife sharpens as the fight goes on.
  - **The Re-Roll ⤨** (b59.131, player) — *the build is unwritten.* The
    pick undoes every mutation selected so far — the level-up picks AND
    the apexes they branched into — and the deck re-deals 1.5× the count
    at random, automatically (the re-roll doesn't ask; card maxes hold;
    a re-dealt card that climbs to 8 auto-resolves a random apex). Deep
    cards are a separate commitment: they survive the unwind, and so do
    position/level/XP/echo. The deal runs the live deck's own weighted
    machine (a random hand, but a coherent one), and it is LOGGED PICKS —
    the auto-save replays the same hand (replaying the card would re-deal
    a different one). The run is yours; the build is the trickster's.
- **Touch**: left-half virtual stick (analog), right-half dash zone (tap
  anywhere to dash; the pad's arc ring shows the cooldown ticking down), pause
  button; the game targets any screen size and zooms out on small ones.
  The play area takes all touch gestures (`touch-action: none` on the game
  canvas; R37 — vertical stick drags were being eaten by page scroll/pan and
  the stick would drop mid-drag; page pan now only exists on the title
  screen). A fullscreen button (title + game-over + pause) puts Android phones into
  landscape fullscreen: the browser bar is hidden and the screen locks
  landscape after entry (the lock is only legal in fullscreen; released on
  exit). Two guards make this safe on Androids whose viewport jumps on
  fullscreen entry: the layout viewport is pinned to its pre-fullscreen
  short edge via the viewport meta (main.js pinViewport), and the camera
  zoom may only zoom out from the first view (render.js vsBase). On iOS the
  platform forbids document fullscreen, so the button hides and the rotate
  hint stands in. A fresh touch run starts HELD under the MOVE/DASH hint
  line until the first touch.
- **Juice**: particles, screen shake, hit-stop, hit flash, additive glow,
  vignette, drifting background motes, procedural music that intensifies.

## Art direction
Deep indigo/black cavern. Additive neon glow everywhere. Player = warm amber
with a bright head and a fading trail — the halo is the meter, and it dims
as the fuel runs low (R48: the old dark-steel dim recede is gone with the
dim state). Creatures =
cyan/teal/violet/magenta. Motes = pale green. The cavern wall is two layers
of real fractal coastlines — a fine Julia filament web (whisper) over a
Mandelbrot seahorse-valley arm pattern (the visible read; R38: the R37
dots+hex lattice read as "just octagons", the player asked for
mandelbrot-esque) — with drifting dust motes above it: texture the eye can
find but never mistake for pickups (only a thin "coast" band glows, far
under pickup brightness; small screens pay a ×1.5 alpha compensation).
Everything rendered procedurally on canvas (no image assets) → fully static,
fast, cohesive.

## Non-goals (deliberate)
- No backend, no builds, no external CDNs beyond optional fonts (system fonts
  used instead). Pure static site for GitHub Pages.
- No forced orientation on phones: portrait works (zoomed out), landscape reads
  better; a gentle hint, not a wall.
