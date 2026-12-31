# The Card System — b59.31 spec

Two player calls, one build:

1. **The text overhaul.** Keep the *themed title* (the world's word for the card),
   but the *body text is the same everywhere* and states **what the card actually
   does** in plain mechanical words — it must not assume you know the card from its
   title. "+30% shot damage", not "Your shots hit 30% hotter."
2. **The Level-10 Branch.** Every card (all 36, new and old) is upgradable to
   **level 10**. Levels 1–9 are the card's normal scaling. On the **10th pick** you
   are offered **three mutually-exclusive apex upgrades** for that one card — pick
   one, it is permanent, the card is maxed. The three must feel different and must
   be designed for *synergy with other cards*.
   > **b59.96 (player):** the ceiling moved **10 → 8** and the branch to the
   > **8th pick** — "don't change any numbers" (the per-level steps and the
   > three apex choices are byte-identical). Read "level 10 / 10th pick /
   > levels 1–9" below as "level 8 / 8th pick / levels 1–7".

---

## Part 1 — the text overhaul (all 36 cards)

Rules for every `desc` (first pick) and `up` (repeat pick):
- Universal: identical in every world. The themed *name* is the only per-world bit.
- Mechanical: name the stat and the amount — "firing rate", "shot damage", "blast
  radius", "move speed", "dash cooldown", "crit damage", "glow", "HP".
- Self-contained: reading the line alone tells you the effect; the title adds
  flavour, never meaning.
- `up` states the delta at that level ("Another +30% shot damage"), not a re-skin.

The per-world `desc` fields in `js/flavor.js` are retired — the flavor table keeps
only `name`. (Case I drops the `desc` assertion, keeps the rename + completeness
gates.)

The final per-card `desc` / `up` for all 36 cards (and the per-level
scaling) lives in **`js/mutations.js`** — implemented to these rules; the
file is the source of truth. (This table was drafted before the sim-map
finalised the numbers — e.g. seeker bolts deal FULL shot damage, Slow Time's
hold scales 0.08s + 0.02s/level, Ward's recharge is 8s − 0.6s/level,
Flare Dash's cost drops 20 → 12 while its burn widens and hits harder,
Second Wind revives at 50% + 5%/level.)

---

## Part 2 — the deck as shipped (player convergence: passive tier + new actives + deep)

The FE called Hyper Rounds and Swift Stride filler (shot speed unfeelable in an
auto-aim game; move speed a low-signal stat). The player's call: **cut them and
replace with two new ideas, and add a PASSIVE TIER for the pure-stat lanes.**
A later pass in the same build: the dash cooldown **doubled** (0.9 → 1.8 s), a
**Coolant** passive was added to buy it back, the old cooldown active (Swift
Phase) became a dash-POWER active (**Blade Dash**), and **Nova Step** (dash
detonates) joined the deep's offer as a fourth max-1 card.

### The passive tier (max 5, no branch)

Pure-stat cards. Same per-level step as the old active, but the ceiling is 5 and
there is no apex: a safe pick you can max in five that never commits. **The cap
is the power cut** — the FE/QA probe showed halved steps break the mid-run
pressure curve (a "skilled" bot drowned at max-concurrent 87). Mote Call is the
one lane the player explicitly sized down ("half the starting point"): +20px.
Coolant is additive: −10% of the (doubled) base per level, so five levels buy
the classic 0.9 s back exactly.

| id | lane | step | max |
|---|---|---|---|
| rapid | firing rate | +20% | 5 |
| stride | move speed | +6% | 5 |
| bulwark | max HP | +25% (+10), heal 25 | 5 |
| motecall | mote pull | +20px | 5 |
| coolant | dash cooldown | −10% (of the 1.8 s base) | 5 |
| leech | mote heal | ×2 the per-mote heal (0.25 base) | 5 |
| hoard | XP | +8% (×1.08) | 5 |
| beam | shot damage | ×1.3 | 5 |
| oversize | shot size + damage | +35% base size, ×1.08 damage | 5 |
| crit | crit chance | +15% (ceiling 75% at five) | 5 |

b59.97: the XP lane (Hoard) and the mote-heal lane (Sap) joined the tier,
their branches cut. b59.151 (player: "This should be a passive card"): Focal
Beam joined — the damage lane is a pure stat, so Surge / Piercing Light /
Overcharge retired with the branch. b59.152 (player: "another candidate for
becoming a passive"): Heavy Shot joined the same way — Sledge / Quake /
Wall Basher retired, and the push lane is Repulsor Rounds' alone (Quake's
size-scaled shove is gone with it). b59.153 (player: "Passive"): Critical
Flash joined — Surekill / Focus / Lucky Shot retired; the crit-CHANCE
ceiling is now 75% (five × 15%) instead of 100%, but crit EVENTS still fire
(base chance, 2× crit damage) and still feed the Executioner apexes
(Overclock / Reaper / Stun).

### The new actives (max 10, 3-way apex)

1. **Seismic Dash** (`seismic`) — *the dash as ground control*: dashing sends a
   shockwave — creatures within 120px (+8px/lvl) take 1× shot damage and are
   slowed 35% (+2%/lvl) for 1s. Apex: **Stomp** (the wave stuns 0.35s) /
   **Faultline** (b59.136, player-picked — the wave leaves a 280px crack
   line through your feet along the dash direction, 2s: creatures crossing
   the band take 1× shot damage ONCE per line, bosses exempt — a line YOU
   place, on a dash you already pay for; Shatter retired with Gravity
   Well) / **Tremor** (each wave hit stacks +10% damage taken, up to 3, 2s
   — the mark is drawn as ground-crack arcs).
2. **Bloodfurnace** (`furnace`) — *HP as a fuel gauge*: below half HP, +12%/lvl
   damage, scaled by how low you are (full at empty). The risk build the pool
   never had. Apex: **Gambit** (while lit, kills heal 4) / **Ember Dash** (while
   lit, the dash hits +50%) / **Last Flame** (crossing below half HP bursts 1×
   shot damage within 100px and refunds 2 glow).
3. **Long Dash** (`phase`, ex-Blade Dash ex-Swift Phase) — *the dash as a
   commitment to distance* (b59.112 player: "dash damage mutation card replace
   with length increase"): the dash runs +15% duration per level at the same
   speed — it travels FARTHER — and invulnerability lasts the WHOLE dash (+0.02
   keeps the base 0.18s), so a longer dash is invincible longer. The dash still
   hits on contact (the commit stays). Apex: **Rephase** (i-frames linger 0.4s
   after the dash ends) / **Deadly Edge** (dashes +150% vs creatures below half
   HP — the Bleeder build's dash) / **Momentum Dash** (each dash grants a Kill
   Momentum stack, `needs: momentum`). The old cooldown apex (Blur) is gone —
   the lane now lives in the Coolant passive.

The other expansion actives (Executioner, Ablative Plating, Glow Capacitor,
Repulsor Rounds, Kill Momentum) are unchanged — see the git history of this
file for the original ten-card draft. (Knowledge Hoard joined the passive
tier in b59.97.)

### b59.134 — the committee's batch (player: "Big idea, get the committee")

FE round complete: the batch ships, but **the friend only as the FE's folded
spec** — the as-specced symmetric leash was "a second gun wearing a friend's
costume" (no player verb touched him; a companion you can't influence is sad,
not fun). The fold makes the dash his lifeline.

1. **Friend ☺** (`friend`, max 8, 3-way apex) — *the friend you can lose.*
   Spend 80 drive: a friend fires beside you with your shot power
   (dmg ×(1.0 + 0.25/lvl); lv8 = 2.75× — under any real Split stack: his
   value is the DECISION, not the total). He **trails a rear arc ~200px
   behind your heading** and **rides your dash** (a lagging pet: the spring
   zips him across a dash — you dash a gap to save him, or dash away and
   leave him to the wolves). He flees the nearest enemy inside 200px. He
   takes **0.5×** of everything that could hit you (body contact, bolts,
   and every central-hazard path via `threatHit`; dashing phases him
   through). The Warden never aims at him. Shatters on death (burst + the
   shatter SFX — a beat); the game re-pays 80 after 2s — a broke meter
   keeps him dead. 30+10/lvl HP (lv8 = 100). Render: a simple smiley face
   tinted with the player's current world-skin (player art call: "one of
   you"), white hurt-flash; the eyes and smile draw in whichever of dark ink or white contrasts the body (b59.154: dark bodies like abyss read a light face). Apex: **Sturdy**
   (+50% HP) / **Big Mouth** (+50% shot dmg) / **Quick Heart** (−20 drive,
   1s return). The re-roll (⤨) unwinds a held friend — a hand that doesn't
   re-deal him shatters him (the live body is not a stat).
2. **Moons ☾** (`moons`, max 8, 3-way apex) — *the solid ring.* Level n =
   n moons on a fixed 70px orbit at 2.2 rad/s. **Edge-triggered bite**:
   one full shot of damage per contact-enter (a lingering overlap doesn't
   re-bite). The FE fold — the ring is SOLID: a bite **shoves the enemy
   35px along the ring normal** (the swarm bumps, bounces, re-approaches:
   a spiked ring, a moat); the Warden is chipped but never shoved (it's a
   mountain). Apex: **Spike Ring** (×2 shove) / **Fanged** (+50% bite) /
   **Gyroscope** (+50% orbit).
3. **Second Wind ❂ (`lastlight`) — RETIRED** (player: "Once per run revive
   mutation seems weird and conflicts with revive depth card, remove"; FE
   concurs with the cleaner reason): the revive fired off an UNMANAGED
   meter — a coin flip on the death frame — and the gate order (50+ before
   20+) let it silently preempt Remembered most of the time. Remembered,
   earned at a gate 3× a run, is the only second chance. Deck 37 → 38
   (−1 + 2).

### The deep (b59.31 player: recurring; b59.116: the descent gates; b59.32: grown to TEN)

**The mechanic changed with it.** R37's deep was once per run at the 5th
Warden kill. b59.31 (player): the offer returned at **every 4th Warden
kill** (4, 8, 12… — the 4, not the 5, against FE's P1 that a normal run
never met the 5th). b59.116 (player: "move the deep offerings back to just
at 5, 10 and 15"): the offer now speaks on **descending into depth 5, 10
and 15** — b59.122: it is the WARDEN KILL that speaks, not the descent
(three fixed, predictable gates, `CFG.deep.offerDepths`; `offerEvery`
retired). It draws **three of the not-yet-held cards** — and one is
taken (b59.148, player: the decline slot is gone; the deep's word is a
commitment, not a tax; out-of-range input is a no-op and the moment
stands). Owned cards leave the pool; the three gates of a long run show
nine of the fourteen — the set keeps a secret, and the deep falls silent
only when all fourteen are held. The deep is the run's slow
meta-curve. The offer is `game.deepOffer` (3 cards).

- **Wadded Shot ❂** (`crown`, b59.112 — replaces Nova Crown, which replaced
  the pulse; the player cut that lane, and the held b59.101 Cooked Rounds
  never shipped and is retired by this) — the gun STAYS, the salvo FUSES:
  every shot becomes ONE round with `dmg = 2 × s.damage × boost ×
  (projCount + seeker × hunter)` and `radius = (projCount + seeker) ×
  projRadius` — 2× the SUM of the volley's damage at the SUM of its sizes.
  Everything rides it: damage cards, Kill Momentum, OVERDRIVE (central in
  damageEnemy), the beacon, crit (one roll for the round), pierce, Heavy
  Shot's size (every fused size scales with projRadius). Split feeds it —
  more shots, a bigger round; the Overload 9th-shot beam is its own weapon
  and still fires. With Simulacrum, each body fuses its OWN salvo (two
  worms, two wadded rounds).
- **Remembered ∞** (`remembered`) — at 0 HP with drive ≥ 20 (3×/run): shatter
  instead of die — burn all drive, 4 s absence, re-form at half HP + 3 s
  invuln. b59.134: the gate is simply Remembered (20+) → death — Last
  Light / Second Wind is retired (a revive off an unmanaged meter is a
  coin flip on the death frame, and the old order let it silently preempt
  Remembered).
- **Undying Drive ◈** (`hardlight`) — drive never decays; kills feed +2
  (instead of +8). The meter becomes a ledger.
- **Nova Step ➤** (`novastep`) — your dash DETONATES, once per dash: 6× shot
  in 200 px, knockback 800. Phased Warden is a ghost. (The burst is gated
  once-per-dash — dashHit ticks every frame; FE round 3 caught the ungated
  ~10×/dash.)
- **Deadfall ❊** (`deadfall`) — every kill detonates: 2× shot in 80 px, kb
  300. Chain kills cascade; the Warden's own death is the biggest one.
- **Relentless ⌗** (`relentless`) — the kill-streak beacon never goes out:
  the 2.6 s window and the hit-break are both disabled. Once lit, the
  +50% is yours until the run ends.
- **War Drum ⚑** (`wardrum`) — while a Warden lives: +50% damage, +25% move
  speed (per-frame flag in the sim; damage applied centrally in
  damageEnemy, speed in updatePlayer).
- **Death Throes †** (`deaththroes`) — below 10% HP: +100% damage (central
  in damageEnemy), +30% fire rate (the fire-interval factor).
- **Trickster's Bargain ☯** (`bargain`, player idea) — the world runs on half
  a soul: the pick halves the living field AND the player's pool (ratio
  preserved); every creature spawned while held arrives halved (first-frame
  hook in updateEnemy, `e.bargained` tag). Ratio-based cards (Finisher,
  Furnace, Death Throes) read the wounded world harder; the price is a
  shorter fuse. Reaches the Simulacrum's echo too (both pools halve).
  b59.131 (player): it also halves the EFFICACY of max-HP growth —
  future Chitin picks grant `ceil(delta/2)`. b59.132 (device: "the
  half-life deep card + simulacrum doesn't give each simulacrum half
  health as it should"): the fold + soul-half act on the WHOLE pool —
  `gain = p.hpGain + echo.hpGain`, `fold = floor(gain/2)`,
  `half = ceil((total - fold) * 0.5)`, then re-split main `ceil(half/2)`
  / echo the floor (gains split the same way). The b59.131 fold hit
  only the main, so Simulacrum-before-bargain left the echo carrying
  the folded-away growth (35/45, not 35/35). Simulacrum's split sets
  `echo.hpGain` (the floor half of the collected gains); the picks are
  order-independent and the run save needs no new field (the pick
  replay rebuilds `hpGain`/`echo.hpGain` in pick order). b59.136 (device:
  "health increases picked up after simulacrum just seem to go to one of
  them, rather than being split"): with two bodies alive, Chitin's +25%
  reads the WHOLE pool (main + echo) and the grant SPLITS — main
  `ceil(give/2)` / echo the floor, the heal splits too (13 + 12 = the
  card's 25), and each body tracks its own share of `hpGain` (the
  bargain's fold already reads both). Single body: exactly the old math.
- **Simulacrum ⧉** (`simulacrum`, b59.32, player) — *you are two.* The pick
  splits the max-HP pool (ceil/floor, total preserved; current HP splits as
  the remainder) and spawns `player.echo` at a fixed 112px offset (b59.33;
  `CFG.deep.simulacrum.offset` — b59.32's 60 let the glow bloom bridge the
  gap on phone; the widest solid body is the garden ladybug's 40.75px
  elytra, so 112 leaves a clear meadow gap — ~30px at harness scale, ~11px
  on a phone — the "stand beside you, not inside you" distance that makes
  the sacrifice decision — which body feeds a hazard — aimable). The echo
  mirrors the main every frame (`syncEcho`); it has its OWN trigger and
  aims at its OWN nearest threat (`nearestTarget(ox, oy)`, own `fireT` —
  roughly double the fire rate, same cards); `fireSalvo(target, ox, oy)`
  fires from either body. Damage: each body has its own contact + i-frames
  (`handleContacts` checks both); area/line hazards keep main-based
  DETECTION but route through `threatHit(x, y, …)` — the closer body pays
  (shockwave ring point, crack point-under-you, meteor impact, strike
  point-on-line, ball centre, eproj impact, spore puff). `damagePlayer` is
  a wrapper over `damageBody(b, …)` (per-body: hp/invuln/absence; shared:
  Ward shield — the pop i-frames BOTH bodies, hurt chain, beacon,
  plating/berserk/wake). Death: a body falls → the survivor carries on as "you"
  (keeps its OWN pool — player call, no regrow — + a re-forming i-frame
  beat, marked by the deep's voice); the fallen one shatters — a big mint
  shatter + deep's voice (FE P1-2: a permanent −50% to the run's texture
  can't be the smallest beat on screen); both fall → the normal
  Remembered → die gates (b59.134: Last Light retired; they fire only for the LAST body —
  a main-fall with a living echo is a promotion, not a revival). The
  **shared beacon is deliberate** (FE P2-2): a hit on EITHER body breaks
  the run's streak — one build, one run; the echo stays on your pressure
  gauge. b59.33 (player reframe, "both equally real"): the second body draws
  through the same `drawPlayer` in the SAME warm gold (the card's mint
  `CFG.deep.simulacrum.tint` is now event identity only — the shatter burst
  + the screen flash), with the dash trail offset; the camera CENTERS ON
  THE GAP MIDPOINT (neither body is "the" player the view follows — each
  sits equidistant either side of centre; when one falls the view re-centers
  on the survivor); the HP bar SPLITS IN TWO — the left half is the left
  body, the right half the right, both the same red, and the wounded half
  flashes white on the frames ITS pool paid (`p.hurtT` / `ec.hurtT`). The pick is a beat (deep's voice + flash + a burst per
  body), not a silent frame. Inter-deep: **Wadded Shot** — each body fuses
  its OWN salvo: two worms, two wadded rounds (the echo's gun feeds the
  same stats, so both rounds carry the same 2×-sum); **Remembered** — while
  the main is absent the echo
  stands frozen in the field: it can be hit, can shatter, does not fire;
  the pair resumes when the main reforms (Simulacrum + Remembered is the
  "a run that doesn't end" build — known, not an exploit). The dash phases
  both bodies; motes/magnet stay main-anchored; the Bargain reaches the
  echo too.

  - **Afterstep ≫** (`afterstep`, b59.33, player) — the dash echoes: for
  1 second after you dash you can dash AGAIN — a free second phase. A
  normal dash ARMS the window (`dashChainPending`); it OPENS
  (`dashChainT = CFG.afterstep.window` = 1.0) when the burst ends. While
  open, the trigger allows a second dash even with `dashCd > 0`; that chain
  dash CONSUMES the window (`dashChainT = 0`) and restarts the cooldown
  (the standard `dashCd = dashCdMax`) — one follow-up per dash, no infinite
  chaining. The cooldown ticks normally during the window (skipping the
  follow-up costs nothing — the card is never worse than not having it).
  Chaining needs a FRESH press (b59.35, QA MAJOR): the trigger is edge-
  gated, so a held Space/Shift or a single 180 ms touch tap never auto-
  chains — one tap is one dash, and the free second phase is a CHOICE made
  inside the gold window. If the body that armed the window falls, the
  window clears with it (no inherited free chain on promotion, b59.35 QA).
  It is a full dash (i-frames, wake, seismic, flare, nova, bomb all
  inherited) and works with both Simulacrum bodies. HUD (b59.34/35, player —
  the labeled PHASE bar is gone): the dash pad itself wears a ring that
  TICKS DOWN — full the moment a dash lands, burning to empty; warm gold
  (`.dash-btn.chain`) while the window is open (the ring is the 1.0 s
  deadline of the free dash), cyan for the normal cooldown, empty when
  ready — and the moment the ring empties the pad does a one-beat warm-gold
  pulse (`.ready-pulse`, b59.35 FE), so "ready" is a signal, not an
  absence. The pad's offsets carry the ring's 9 px reach so the full circle
  stays on screen at phone scale (b59.35 FE P1).
  - **The Re-Roll ⤨** (`reroll`, b59.131, player) — the build is
  unwritten. `rerollBuild()` (game.js): the unwind replaces the player's
  stat block + maxHp + hpGain with a fresh pool, carrying over ONLY the
  deep-card stat flags (commitments, not mutations) and the deep-owned
  `mutCount`; `apexChosen` and `lastMut` reset; the pick log keeps its
  'd' entries and drops every 'm'/'a'. The re-deal runs
  `rollOptions`' own weighted machine `round(oldCount × 1.5)` times
  (random card of the offered three each time; the Vigor pad is
  skipped; a card that climbs to 8 auto-resolves a RANDOM apex —
  `apexChosen[id]`, `mutCount[id] = max`, the apex's `apply`). The deal
  is logged picks, so `restoreRun` replays the SAME hand — the 'd'
  reroll entry replays OWNERSHIP ONLY (applying it would re-deal a
  different random hand). Position/level/XP/echo survive — only the
  build is rewritten.
- **Emberwake ≋** (`emberwake`, b59.148, player) — the dash leaves a
  burning trail: the dash's path (the same segment the Wake Current pulls
  along) lingers 4 s as a burning line — a DoT on whatever stands in the
  band (1× shot per second, continuous: a creature on the line for
  1 s pays 1×; the line dies, the bite stops). The Warden is exempt (the
  dash-line convention — Faultline, Seismic). Composes with Wake Current
  (the current drags creatures onto the line the embers burn) and
  Faultline (both lines run the dash's axis). b59.148, same build: the
  dash's pushes are retired (the base body-check 340 with the b59.127 base
  hit; Flare Dash's 620 shove — undocumented, gone with it) — the dash is
  a pure phase that touches nothing except card-owned strikes.
  b59.149 (device pass on the AC's P0 "the hazard's reach is invisible" —
  the original hairline couldn't be read): the band IS the attack and the
  ribbon draws it exactly (2× halfW), so the visible fire IS the damage
  area — halfW 15 → 40 ("the actual attack should be wider too") → **21**
  ("a bit thinner, match the player diameter": the corridor is the
  player's drawn diameter, 14 × 1.5 × 2 = 42px). The draw (player rulings
  149b–149m): BURNING, not pre-burnt — the char base is gone; ONE capsule
  filled with a gradient ACROSS the band (red rim → orange → amber →
  white-hot core, "could the whole thing just be a red orange white
  gradient?"; "still too much red" → red is the rim only); no outline ring
  ("I don't like the big outline around it") — the gradient's very edge
  fades to transparent (149k/l, a soft fade over the outer ~14%); a
  per-frame flicker; the fire is ALIVE with rising ember particles born in
  the sim (game.js, biased to the fresh end, 0.4–0.9 s life,
  white-hot/amber/red mix — they freeze with the world), capped at 7 live
  embers (149m, for performance); the rate + alpha starve over the last
  1.5 s (cool-out). (149j: the capsule carries its own path — an earlier
  pass dropped it along with the removed halo, so the band silently stopped
  rendering; the band now draws the approved look.)

### Apex system mechanics
- Card data: `apex: [ {id, name, icon?, desc, apply, needs?}, ×3 ]` on actives
  (all `max: 10`). `needs: '<cardId>'` tags an apex whose power requires a
  partner card (Reaper→Finisher, Second Skin→Ward,
  Momentum Dash→Kill Momentum); the ASCEND screen dims + tags it only while the
  partner is unowned (it still works if you pick the partner later).
- `rollOptions` keeps a card in the pool until its count hits its max (max 8
  active / max 5 passive — b59.96: active cap 10 → 8; b59.97: the XP lane
  and the mote-heal lane join the passive tier, 5 → 7 passives; b59.151:
  Focal Beam joins, 7 → 8; b59.152: Heavy Shot joins, 8 → 9; b59.153:
  Critical Flash joins, 9 → 10). Picking an active at count 7 does
  **not** apply an 8th increment — it opens the **apex screen**. A passive's
  5th pick just applies.
- Choosing an apex: `mutCount[id] = 8`, the apex `apply` runs, the choice is
  recorded (`game.apexChosen[cardId]`), and the level-up chain resumes. The three
  are mutually exclusive by construction (one pick, card leaves the pool).
- The ASCEND screen: permanence said out loud ("final: this card won't be
  offered again"), the deep's dark breath as the beat (`audio 'deep'`), not the
  routine level-up chime.
- The deep's fourteen cards were never in the level-up pool and keep their
  max-1 rule-inversion identity (they are the only rule-inversions left — the
  pool's old max-1s are max-10 now). b59.31 (player): the offer recurred at
  every 4th Warden kill; b59.116 (player): it speaks at depths 5 / 10 / 15
  (b59.122: the gate is the WARDEN KILL, not the descent); b59.148 (player):
  one of the three offered cards is taken — the decline slot is gone; b59.32
  added the tenth (Simulacrum); b59.33 the eleventh (Afterstep); b59.127
  the twelfth (Deep Slam); b59.131 the thirteenth (The Re-Roll); b59.148 the
  fourteenth (Emberwake).

## Part 3 — FE/QA convergence (b59.31)

**FE P0 — the OVERDRIVE lock.** `fever.sustained` (glow fade ×0.5) +
`capacitor.supercharge` (glow gain ×2) made OVERDRIVE *permanent*, deleting the
meter — the game's core tension. Sustained nerfed to "fades 25% slower" (×0.75):
the Siren (Fever + Supercharge + Overcharge + Frenzy) stays the best OVERDRIVE
build without becoming a standing condition.

**FE P1 — text.** The `up` lines that dropped their numbers were rewritten to
state the delta (flaredash "Burn 4px wider, glow cost −1, damage +0.25×",
slowlight's `desc` carried 0.08s + 0.02s/lvl at the time, ward/scorch/lastlight/
boomerang/slipstream/momentum the same); `crit` prints its cap.

**FE P1 — third wheels re-tooled** (one flat-stat sibling per triplet became a
synergy or identity): split/tight → **Volley Focus** (+5%/extra projectile),
oversize/dense → **Wall Basher** (+50% vs husks), phase/drift → **Momentum Dash**
(dash earns a Kill Momentum stack), leech/heartseed → **Blood Debt** (×2
lifesteal below half HP — b59.41 Sap rework: now ×2 MOTE-HEAL below half
HP), thorns/spines → **Wounding Spines** (reflection
brands the attacker), finisher/mercy → **Clean Kill** (true-kill glow refund),
fever/fevered → **Pyre** (shots brand while OVERDRIVE — not "big version of the
lane").

**QA fixes.** `flaredash.inferno`/`embers` were dead apexes (no sim hook) — the
flare's damage/reach now read them; the `const dmgBoost` crash on Volley Focus;
Momentum Dash arming the stack-expiry clock; the `needs` dim keyed on
*unowned* (not declared); Boomerang/Twist text 25%→22.5%; Pyre/Spines brands
own per-enemy tick flags (survive OVERDRIVE dropping); dead CFG fields removed
(keeping `arc.mul` — `chainArc` reads it through an alias); Ward/Aegis 0.5→0.6
(feel-check: a full-hit shield every 1.3s could free the Warden fight); Case L
refill assertion tolerance 10s→30s (stochastic director, 1-in-5 flake).
