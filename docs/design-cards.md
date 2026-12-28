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

## Part 2 — the ten new cards (each max 10, 3-way apex at 10)

Each new card owns a lane the 26-card pool never had. Levels 1–9 scale one lever;
the three apexes branch it in *different directions*, each built to compound a
specific build. (Exact per-level numbers + sim hooks are finalised against the
stat-consumption map; the identities and the three apex directions below are the
design.)

1. **Mote Call** — *economy*: +40px mote pull range per level.
   Apex: **Vacuum** (pulled motes give +25% XP) / **Streak Magnet** (chained
   pickups within 1s grow your pull range) / **Harvest** (pulled motes also feed
   +1 glow).
2. **Slow Mending** — *sustain*: +1 HP/s per level.
   Apex: **Battlefield Mending** (×2 regen while OVERDRIVE) / **Feast** (kills heal
   5 instantly) / **Last Ditch** (below 30% HP, regen ×3).
3. **Swift Stride** — *mobility*: +6% move speed per level.
   Apex: **Weave** (your Slipstream wake doubles the Stride bonus) / **Afterburner**
   (+50% move speed for 0.5s after a kill) / **Danger Speed** (the bonus doubles
   while a creature is within 60px).
4. **Hyper Rounds** — *projectile tempo*: +12% shot speed per level.
   Apex: **Mach** (shots pierce +1) / **Longshot Feed** (your Long Shot distance
   scaling ×2 — fast shots fly far, the pair compound) / **Sprint Shot** (1s after
   dashing, shots fire at +100% speed).
5. **Executioner** — *crit power*: +50% crit damage per level (200% → 650%).
   Apex: **Overclock** (+15% crit chance while OVERDRIVE) / **Reaper** (crits also
   apply Finisher's wounded bonus again) / **Stun** (crits stun the target 0.3s).
6. **Ablative Plating** — *damage reduction*: −6% damage taken per level.
   Apex: **Shard** (absorbed hits reflect 20% back) / **Second Skin** (Plating
   doubles while a Ward is up) / **Molten Core** (below 25% HP, +15% Plating and
   you scorch attackers).
7. **Knowledge Hoard** — *meta-economy*: +8% XP per level.
   Apex: **Compound** (each level-up you take grants +2% XP permanently) /
   **Overstudy** (+25% XP while OVERDRIVE) / **Echo** (5s after a level-up, XP ×3).
8. **Glow Capacitor** — *meter fuel*: +15% glow from kills per level.
   Apex: **Supercharge** (glow gain ×2 while OVERDRIVE) / **Bank** (+20 glow cap) /
   **Feed** (while OVERDRIVE, your glow heals 1 HP/s).
9. **Repulsor Rounds** — *control*: shots push creatures back, more per level.
   Apex: **Bulldoze** (×2 knockback on tanks) / **Riot** (0.5s after a kill, knockback
   ×3) / **Skitter** (a knocked creature that slams a wall takes splash damage).
10. **Kill Momentum** — *rhythm*: +4% damage per recent-kill stack (max 10, stacks
    decay in 2s).
    Apex: **Frenzy** (at max stacks: +25% firing rate for 3s) / **Berserk** (at max
    stacks: take 20% less damage for 3s) / **Echo Kill** (when the stacks fall, the
    lost damage detonates in a ring around you).

### Apex system mechanics
- Card data: `apex: [ {id, name, icon, desc, apply}, ×3 ]`, all `max: 10`.
- `rollOptions` keeps a card in the pool until its count hits 10. Picking a card at
  count 9 does **not** apply a 10th increment — it opens the **apex screen** (a
  `levelup`-style pause) showing that card's three apexes.
- Choosing an apex: `mutCount[id] = 10`, the apex `apply` runs, the choice is
  recorded (`game.apex[id]`), and the level-up chain resumes. The three are
  mutually exclusive by construction (one pick, card leaves the pool).
- Deep's cards (Crown/Remembered/Hard Light) are untouched — they were never in the
  level-up pool and keep their max-1 rule-inversion identity.
