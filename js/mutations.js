// mutations.js — the upgrade cards picked on level-up. Pure data + apply.
//
// b59.31 (player) — the card overhaul:
//   * UNIVERSAL TEXT. The themed NAME is the only per-world bit (flavor.js);
//     `desc`/`up` state WHAT THE CARD DOES mechanically, identically in every
//     world. Read the line alone and you know the effect — the title is
//     flavour, never meaning.
//   * EVERY ACTIVE CARD RUNS TO LEVEL 8 (b59.96, player: max at 8, branch
//     at 8, "don't change any numbers" — the per-level steps and the three
//     apex choices are byte-identical; only the ceiling moved). Levels 1–7
//     are the card's normal scaling (`apply`, called per pick). The 8th
//     pick does NOT apply an 8th increment — it opens the 3-way APEX
//     screen. Picking an apex is the level-8 upgrade: mutually exclusive,
//     permanent, the card leaves the pool at 8. The apex is designed for
//     SYNERGY with the other cards — the three choices each point a
//     specific build.
//   * 36 cards: the original 26 + 10 new lanes (economy, sustain, mobility,
//     shot tempo, crit power, reduction, XP, meter fuel, control, kill rhythm).
//
// Apex entries: { id, name, desc, apply } — `apply` is a no-op when the whole
// effect lives in a sim hook keyed on the apex id (game.js / entities.js).

import { shuffle } from './util.js';
import { CFG } from './config.js';
import { burst } from './entities.js'; // b59.32: Simulacrum's first-appearance beat

// b59.157 (player ruling: percentages add): the BASE damage stat is additive
// off CFG.weapon.damage. Focal Beam (+30%/lvl) and Heavy Shot (+8%/lvl) both
// write this stat, so they share ONE re-derive that sums both contributions:
//   damage = base × (1 + 0.3×beam + 0.08×oversize)
// Idempotent — each pick recomputes the whole stat from the base + both
// levels, so pick order and the restore/re-roll replay all land on the same
// number. (The old code did `damage *= 1.3` / `*= 1.08`, which COMPOUNDED:
// Focal Beam maxed was ×1.3^5 = ×3.71; now it's ×(1 + 0.3×5) = ×2.5.)
const rederiveDamage = (g) => {
  const p = g.player;
  p.stats.damage = p.stats.damageBase
    * (1 + 0.3 * (g.mutCount.beam || 0) + 0.08 * (g.mutCount.oversize || 0));
};

export const MUTATIONS = [
  {
    // b59.151 (player: "This should be a passive card"): a pure damage
    // stat lane — the passive tier (max 5, no branch). The three apexes
    // (Surge / Piercing Light / Overcharge) retire with the branch; the
    // Overcharge sim hook is cut in game.js.
    id: 'beam', name: 'Focal Beam', icon: '✷', max: 5, tint: '#fafbb6', hue: 92,
    desc: '+30% shot damage.',
    up: 'Another +30% shot damage.',
    apply: (g) => { rederiveDamage(g); }, // b59.157: additive off the base (was `*= 1.3`)
    passive: true,
  },
  {
    // b59.31 (player): the PASSIVE TIER. Pure-stat cards — max 5, no
    // branch. Same per-level step as the old active, but the ceiling is 5:
    // a safe pick you can max in five, that never commits (no apex
    // ceremony, no identity). The max-10 branched tier is for identities.
    // (The step is NOT halved — FE/QA probe: halved steps broke the
    // mid-run pressure curve; the cap IS the power cut.)
    id: 'rapid', name: 'Rapid Pulse', icon: '≋', max: 5, tint: '#f4fbb6', hue: 108,
    desc: '+5% firing rate.',
    up: '+5% firing rate.',
    // b59.157 (player ruling: percentages add): +5%/level is ADDITIVE off the
    // base — five levels is ×1.25, not ×1.05^5 = ×1.276. Same from-base model
    // as Heavy Shot's size (b59.133) and Swift Stride's speed.
    apply: (g) => { g.player.stats.fireRate = CFG.weapon.fireRate * (1 + 0.05 * Math.max(1, g.mutCount.rapid || 0)); },
    passive: true,
  },
  {
    id: 'split', name: 'Split Shot', icon: '⋈', max: 8, tint: '#effbb6', hue: 124,
    desc: '+1 projectile per volley.',
    up: '+1 projectile per volley.',
    apply: (g) => { g.player.stats.projCount += 1; },
    // b59.145 (player sign-off): the stat trio (Volley / Volley Focus /
    // Heavy Rounds) is replaced by three shapes: a rim geometry (Rim Shot),
    // a back-cover mirror (Backfire), a range tax (Shotgun).
    apex: [
      { id: 'rimshot', name: 'Rim Shot', desc: 'Your shots bounce once off the arena rim.', apply: () => {} },
      { id: 'backfire', name: 'Backfire', desc: 'Each shot also fires a twin at 180° behind you.', apply: () => {} },
      { id: 'shotgun', name: 'Shotgun', desc: 'Your shots deal 3× damage but vanish at 300px.', apply: () => {} },
    ],
  },
  {
    // b59.145 (player sign-off): the stat trio (Railgun / Keelhaul / Long
    // Blade) is gone: Lance Barrage, Deep Cut, Double Tap.
    // b59.146 (player: "the base should not home, that's the homing shot
    // mutation's realm"): the base is a STRAIGHT pierce again — homing
    // returns only as the Seeker Bolt synergy (shots + the extra bolt
    // become homing piercing missiles).
    id: 'pierce', name: 'Piercing Shot', icon: '→', max: 8, tint: '#e9fbb6', hue: 142,
    desc: 'Shots pass through +1 creature.',
    up: 'Shots pass through +1 more creature.',
    apply: (g) => { g.player.stats.pierce += 1; },
    apex: [
      { id: 'lance', name: 'Lance Barrage', desc: 'A shot that passes through 3 or more creatures explodes on exit for 2× shot damage in a 120px radius.', apply: () => {} },
      { id: 'deepcut', name: 'Deep Cut', desc: 'Each creature a shot passes through extends its travel by 10%, up to +50%.', apply: () => {} },
      { id: 'doubletap', name: 'Double Tap', desc: 'Your shots can strike the same creature twice.', apply: () => {} },
    ],
  },
  {
    // b59.152 (player: "Seems like another candidate for becoming a
    // passive"): a size + damage stat lane — the passive tier (max 5,
    // no branch). The three apexes (Sledge / Quake / Wall Basher) retire
    // with the branch; the Quake shove and the husk bonus sim hooks are
    // cut in game.js (the push lane is Repulsor Rounds' alone now).
    id: 'oversize', name: 'Heavy Shot', icon: '◉', max: 5, tint: '#effbb6', hue: 124,
    desc: 'Each: shot size +35% of the base size, shot damage +8%.',
    up: 'Each: shot size +35% of the base size, shot damage +8%.',
    apply: (g) => {
      const p = g.player;
      // b59.133 (player: "the size increase should be +35% of the
      // ORIGINAL base size per level, not a compounding factor"): the
      // radius is derived from the base at the current level (1 +
      // 0.35×n). The pick replay (restore/re-roll) is the same formula,
      // so the rebuild is identical.
      p.stats.projRadius = CFG.weapon.projRadius * (1 + 0.35 * Math.max(1, g.mutCount.oversize || 0));
      rederiveDamage(g); // b59.157: additive off the base (was `*= 1.08`)
    },
    passive: true,
  },
  {
    // b59.31 (player): the cooldown lane moved to the Coolant passive, so
    // this slot became the dash-POWER active — the skill verb gets a commit
    // lane of its own. (id kept: the 19 themed flavor names + the rephase /
    // drift sim hooks still key on 'phase'.)
    // b59.112 (player: "dash damage mutation card replace with length
    // increase (further and invincible for longer as dash takes a longer)"):
    // the card is LONG DASH — +15%/level duration (same speed → the dash
    // travels farther). The dash already i-frames for its whole duration
    // (game.js sets invuln to the full dashT on every dash), so the
    // longer trip simply carries those i-frames farther — the card only
    // adds distance. b59.124 (player, device: the old text "you are
    // invincible for the whole dash" made a BASE property sound like the
    // card's gift — "makes it sound like you weren't before this"): the
    // text now says exactly what the card adds. b59.127: the base dash hit
    // is retired — the dash is a pure phase, and Deadly Edge (the apex) is
    // the dash's strike itself now.
    id: 'phase', name: 'Long Dash', icon: '⇶', max: 8, tint: '#b7fbb6', hue: 286,
    desc: 'Your dash goes 15% farther.', // b59.130 (player): the invulnerability clause was noise — the card says its gift
    up: 'Your dash goes 15% farther again.',
    apply: (g) => { g.player.stats.dashExtend += 0.15; },
    apex: [
      { id: 'rephase', name: 'Rephase', desc: 'Your invulnerability lingers 0.4s after the dash ends.', apply: () => {} },
      { id: 'deathedge', name: 'Deadly Edge', desc: 'Your dash strikes creatures below half HP for 3× your shot.', apply: () => {} }, // b59.127: re-based — the apex is the strike itself now (the base dash hit is retired)
      { id: 'drift', name: 'Momentum Dash', desc: 'Each dash grants a Kill Momentum stack.', needs: 'momentum', apply: () => {} },
    ],
  },
  {
    // b59.31 (player): passive tier — the dash-cooldown lane. The base
    // cooldown doubled this build; five levels of −10% (additive) buy the
    // classic 0.9s back.
    id: 'coolant', name: 'Coolant', icon: '⟳', max: 5, tint: '#c9e2fb', hue: 200,
    desc: 'Dash cooldown −10% per level.',
    up: 'Dash cooldown −10% more.',
    apply: (g) => {
      const p = g.player;
      p.stats.dashCdCut += 1;
      p.stats.dashCdMax = Math.max(0.2, p.stats.dashCdMax - p.stats.dashCdBase * 0.1);
    },
    passive: true,
  },
  {
    // b59.31 (player): passive tier (max 5, no branch) — the HP stat lane.
    id: 'bulwark', name: 'Chitin', icon: '⛨', max: 5, tint: '#bdfbb6', hue: 268,
    desc: '+25% max HP, and heal 25.',
    up: '+25% max HP, and heal 25.',
    apply: (g) => {
      const p = g.player;
      // b59.136 (player, device: "health increases picked up after
      // simulacrum just seem to go to one of them, rather than being
      // split"): with two bodies the pool is BOTH pools — the +25% reads
      // the whole pool, and the grant SPLITS (the pick's split-pool
      // contract, carried into future growth). Single body: exactly the
      // old math.
      const ec = p.echo && p.echo.alive ? p.echo : null;
      const pool = p.maxHp + (ec ? ec.maxHp : 0);
      const delta = Math.round(pool * 1.25 + 10) - pool;
      // b59.131 (player: the bargain halves the efficacy of ALL health
      // increases, already taken and future): while the bargain is held
      // the pool growth runs at half rate. The grant is tracked in
      // p.hpGain (the pool's collected gains) so the bargain can fold
      // the already-taken gains retroactively — per body, the way the
      // bargain's re-split already reads it.
      const give = p.stats.bargain ? Math.ceil(delta * 0.5) : delta;
      const mGive = ec ? Math.ceil(give / 2) : give;
      p.maxHp += mGive;
      p.hpGain = (p.hpGain || 0) + mGive;
      p.hp = Math.min(p.maxHp, p.hp + (ec ? 13 : 25));
      if (ec) {
        ec.maxHp += give - mGive;
        ec.hpGain = (ec.hpGain || 0) + (give - mGive);
        ec.hp = Math.min(ec.maxHp, ec.hp + (25 - 13)); // the heal splits too: 13 + 12 = the card's 25
      }
    },
    passive: true,
  },
  {
    // b59.41 (device: "the powerup that gives you lifesteal is way too
    // powerful"): the damage-heal was a damage amplifier wearing a heal
    // costume — every hit dealt was a hit recovered, and crits/finishers
    // multiplied the drain. Now it heals OFF THE LIGHT: +1 HP per mote
    // collected (+1 per level). Motes are the game's movement economy —
    // the card pays for the same walking the run already demands, and a
    // shot that misses heals nothing.
    // b59.124 (player, device: "HP from motes too good — make first card
    // 0.25HP per mote then make each upgrade double it"): the heal curve
    // is 0.25 → 0.5 → 1 → 2 → 4 HP/mote across the five levels (a big
    // L1 nerf, roughly the old top end at max).
    id: 'leech', name: 'Sap', icon: '⌬', max: 5, tint: '#d0fbb6', hue: 214,
    desc: 'Motes you collect heal you: +0.25 HP each.', // b59.93: flat per mote (the b59.42 "by the mote's worth" scale is cut)
    up: 'Doubles the heal per mote.', // b59.102: reads standalone
    apply: (g) => { const s = g.player.stats; s.moteHeal = s.moteHeal > 0 ? s.moteHeal * 2 : 0.25; },
    // b59.97 (player: "same for the hp more mutation" — confirmed: Sap):
    // the mote-heal lane joins the PASSIVE TIER (max 5, no branch). The
    // three apexes (Drain / Thirst / Blood Debt) retire with the branch;
    // their sim hooks are cut in game.js.
    passive: true,
  },
  {
    // b59.153 (player: "Passive"): the crit-CHANCE lane is a stat — the
    // passive tier (max 5, no branch; the ceiling is now 75%, not the old
    // 100% at level 7+). The three apexes (Surekill / Focus / Lucky Shot)
    // retire with the branch; the Lucky Shot sim hook is cut in game.js.
    // Crit EVENTS still exist (base chance + 2× crit damage) and still feed
    // the Executioner apexes (Overclock / Reaper / Stun).
    id: 'crit', name: 'Critical Flash', icon: '✦', max: 5, tint: '#e2fbb6', hue: 160,
    desc: '+15% crit chance (crits deal 200%, chance caps at 100%).',
    up: '+15% crit chance (caps at 100%).',
    apply: (g) => { g.player.stats.crit = Math.min(1, g.player.stats.crit + 0.15); },
    passive: true,
  },
  {
    id: 'seeker', name: 'Seeker Bolt', icon: '➳', max: 8, tint: '#dcfbb6', hue: 178,
    desc: 'Also fire 1 homing bolt per volley (half damage, slower).',
    up: '+1 homing bolt per volley.',
    apply: (g) => { g.player.stats.seeker += 1; },
    apex: [
      { id: 'chaos', name: 'Chaos Jump', desc: 'After a hit, a homing bolt with no target in range leaps 300px in a random direction (once per bolt).', apply: () => {} },
      { id: 'hunter', name: 'Hunter', desc: 'Homing bolts hit as hard as your gun (full damage).', apply: () => {} },
      { id: 'lockon', name: 'Lock On', desc: 'Homing bolts acquire targets at double range.', apply: () => {} },
    ],
  },
  {
    id: 'aoe', name: 'Detonator', icon: '✹', max: 8, tint: '#d6fbb6', hue: 196,
    desc: 'Kills explode: +55 blast radius, +14 blast damage.',
    up: '+55 blast radius, +14 blast damage.',
    apply: (g) => { g.player.stats.aoeRadius += 55; g.player.stats.aoeDmg += 14; },
    apex: [
      { id: 'bigblast', name: 'Big Blast', desc: '+200 blast radius, +70 blast damage.', apply: (g) => { g.player.stats.aoeRadius += 200; g.player.stats.aoeDmg += 70; } },
      { id: 'cascade', name: 'Cascade', desc: 'A blast that kills detonates again.', apply: () => {} },
      { id: 'shockring', name: 'Shock Ring', desc: 'Blasts knock creatures back.', apply: () => {} },
    ],
  },
  {
    id: 'thorns', name: 'Thorns', icon: '◬', max: 8, tint: '#bdfbb6', hue: 268,
    desc: 'Reflect 30% of contact damage.',
    up: 'You reflect 30% more of contact damage.', // b59.102: reads standalone
    apply: (g) => { g.player.stats.thorns += 0.3; },
    apex: [
      { id: 'porcupine', name: 'Porcupine', desc: 'Reflect 150% more contact damage.', apply: (g) => { g.player.stats.thorns *= 5; } },
      { id: 'barbs', name: 'Barbs', desc: 'Heal 25% of the damage you reflect.', apply: () => {} },
      { id: 'spines', name: 'Wounding Spines', desc: 'Your reflected damage brands the attacker (4 damage/s for 2s).', apply: () => {} },
    ],
  },
  {
    // b57: the killing blow. b59.157: +50%/level (was +75%), additive in the b59.157 damage pool.
    id: 'finisher', name: 'Finisher', icon: '✂', max: 8, tint: '#b6fbc0', hue: 316,
    desc: 'Creatures below half HP take +50% damage from you.',
    up: 'Creatures below half HP take +50% more damage.', // b59.102: reads standalone
    apply: (g) => { g.player.stats.finisher += 1; },
    apex: [
      { id: 'collateral', name: 'Collateral', desc: 'Overkill damage bounces to the nearest creature within 200px.', apply: () => {} },
      { id: 'hunger', name: 'Hunger', desc: 'The wounded band widens: creatures below 75% HP.', apply: () => {} },
      { id: 'dashkill', name: 'Dash on the Kill', desc: 'Killing a creature below half HP readies your dash.', apply: () => {} },
    ],
  },
  {
    // b59.31 max 10: the drive cost drops 20 → 11, the burn widens +4px and
    // hits +0.25× per level (CFG.flareDash). b59.96: max 8 — the cost now
    // bottoms out at 13 (20 − 7).
    id: 'flaredash', name: 'Flare Dash', icon: '✸', max: 8, tint: '#b6fbca', hue: 344,
    desc: 'With 40+ drive: your dash travels 40px farther and strikes for 4× shot damage. Costs 20 drive (−1 per level).',
    up: 'Your dash reaches 4px wider, drive cost −1, damage +0.25×.', // b59.102: reads standalone
    apply: (g) => { g.player.stats.dashFlare += 1; },
    apex: [
      { id: 'gather', name: 'Gather', desc: 'Your flare pulls the creatures it strikes toward you.', apply: () => {} },
      { id: 'thepath', name: 'The Path', desc: 'Your flare strikes every creature along the dash path.', apply: () => {} },
      { id: 'kindle', name: 'Kindle', desc: 'Every dash is a flare — it costs no drive.', apply: () => {} },
    ],
  },
  {
    // b59.44 (player: "maybe overload costs drive?") — the BIG SWING. Every
    // 9th shot becomes a beam that runs the whole arena for 3×+ shot damage,
    // but only when you can pay for it: 20 drive (−1/level). The cost is
    // the card — keep the meter fed with kills and motes and the beat keeps
    // coming; let it run dry and the 9th shot goes out plain. The same
    // spend grammar as Flare Dash (with 40+... costs 20), so the rule is
    // one the deck already knows.
    id: 'overload', name: 'Overload', icon: '⋔', max: 8, tint: '#fff0b6', hue: 48,
    desc: 'Every 9th shot becomes a beam: 3× shot damage, it pierces the whole arena. Costs 20 drive.', // b59.50 (device: "text too long") — 117 → 85, the doubled "20 drive" gone
    up: 'Your every-9th-shot beam: +0.25× damage, −1 drive.', // b59.102: reads standalone
    apply: (g) => { g.player.stats.overload += 1; },
    apex: [
      { id: 'freeburn', name: 'Freeburn', desc: 'While OVERDRIVE: beams cost no drive.', apply: () => {} },
      { id: 'latch', name: 'Latch', desc: 'Your beam stuns the creatures it crosses for 0.4s.', apply: () => {} },
      { id: 'afterlight', name: 'Afterlight', desc: 'Your beam leaves a burning path: for 3.5s the line stays and creatures crossing it take 6 damage/s.', apply: () => {} },
    ],
  },
  {
    // b57: a damage-over-time lane. b59.31 max 10: 4 dps/level for 2s.
    id: 'scorch', name: 'Scorch', icon: '♨', max: 8, tint: '#e2fbb6', hue: 160,
    desc: 'Shots apply a burn: 4 damage/s per level, for 2s.',
    up: "Shots' burn: +4 damage/s.", // b59.102: reads standalone
    apply: (g) => { g.player.stats.scorch += 1; },
    apex: [
      { id: 'slowburn', name: 'Slow Burn', desc: 'Burning creatures move 30% slower.', apply: () => {} },
      { id: 'firewall', name: 'Firewall', desc: 'Burning creatures cannot hurt you on contact.', apply: () => {} },
      { id: 'spread', name: 'Spread Flame', desc: 'A creature that dies while burning passes the brand to 3 nearby.', apply: () => {} },
    ],
  },
  // (b59.100, player: "Storm Bank and Storm Feast are very similar" →
  // differentiate → then "completely fresh" → then the card itself:
  // RETIRED. Gilded Feast / the blackfeast lane is gone from the pool —
  // Drive Capacitor owns the meter lane alone. 33 → 32 actives.)
  // (b59.134, player: "Once per run revive mutation seems weird and
  // conflicts with revive depth card, remove" — FE concurs: the revive
  // fired off an UNMANAGED meter (a coin flip on the death frame), and
  // the gate order (50+ before 20+) let it silently preempt Remembered
  // most of the time. Second Wind / lastlight is RETIRED; Remembered —
  // earned at a gate, 3× a run — is the only second chance.)
  {
    // b59.134 (player: "Spend 80 drive summon a friend who shoots
    // projectile..." + FE fold): he TRAILS your rear arc and RIDES your
    // dash (a lagging pet — the game's one skill verb touches him: you
    // dash a gap to save him, or dash away and leave him to the wolves),
    // flees the nearest enemy, fires at the nearest enemy with your shot
    // power, and takes half of everything that could hit you. The Warden
    // never aims at him. He shatters; 80 + 2s brings him back. Only one.
    // b59.145 (player sign-off): the stat trio (Sturdy / Big Mouth /
    // Quick Heart) is replaced by three jobs: the decoy (Taunt Cry, the
    // player's own example), the spotlight (Marksman), the area cleaner
    // (Shell Fire).
    id: 'friend', name: 'Friend', icon: '☺', max: 8, tint: '#fbb6f2', hue: 300,
    desc: 'Spend 80 drive: a friend fires beside you. He is free: he stays within reach, shoots the nearest enemy and runs from danger. Each: +10 friend HP, +25% friend damage.',
    up: '+10 friend HP, +25% friend damage.',
    apply: (g) => { g.player.stats.kin += 1; },
    apex: [
      { id: 'taunt', name: 'Taunt Cry', desc: 'Every 30s your friend shouts: all enemies target him for 10s. He takes half damage as usual.', apply: () => {} },
      { id: 'marksman', name: 'Marksman', desc: 'Enemies hit by your friend take +20% damage from you for 3s.', apply: () => {} },
      { id: 'shellfire', name: 'Shell Fire', desc: 'Your friend\'s shots burst on impact: 1× shot damage in a 60px radius.', apply: () => {} },
    ],
  },
  {
    // b59.134 (player: "Satellite balls that circle you at fixed distance
    // and deal contact damage..."), b59.144 (player: "the moon has a push? I
    // didn't want that"): the FE fold's shove is GONE — the bite IS the tooth
    // (one shot of damage per contact-enter, a lingering overlap doesn't
    // re-bite); Spike Ring re-homed from shove-power to bite damage.
    // b59.145 (player sign-off): the stat trio (Spike Ring / Fanged /
    // Gyroscope) is replaced by three ring shapes: the gravity well inside
    // the ring (Lunar Pull), the doubled ring (Binary Moons), the wide
    // ring (Far Orbit).
    id: 'moons', name: 'Moons', icon: '☾', max: 8, tint: '#b6d9ff', hue: 210,
    desc: 'A moon circles you and hits enemies it touches (one shot of damage).', // b59.162 (player): the "Each:" prefix is cut
    up: '+1 moon.',
    apply: (g) => { g.player.stats.moons += 1; },
    apex: [
      { id: 'lunarpull', name: 'Lunar Pull', desc: 'Your moons orbit 50% faster. Enemies inside your ring of moons are slowed 50%. The Warden is slowed in its normal movement only.', apply: () => {} },
      { id: 'binary', name: 'Binary Moons', desc: 'Each moon splits into two moons at half size.', apply: () => {} },
      { id: 'far', name: 'Far Orbit', desc: 'Your moons orbit at double distance (600).', apply: () => {} },
    ],
  },
  {
    // b57: the defensive tempo card. b59.31 max 10: recharge 8s − 0.6s/level.
    id: 'ward', name: 'Ward', icon: '⬡', max: 8, tint: '#ffe9b6', hue: 50,
    // b59.124 (player, device: "the staring shield cooldow is too good —
    // start at 1min and improve from there"): 60s at L1, −5s per level,
    // max 8 → 25s at the cap. The shield starts as a rare big save; the
    // lane's investment genuinely pays off.
    desc: 'A shield absorbs the next hit. Recharges in 60s (−5s per level).',
    up: 'Your shield recharges 5s faster.', // b59.102: reads standalone
    apply: (g) => { g.player.stats.ward += 1; },
    apex: [
      { id: 'bastion', name: 'Bastion', desc: 'Your shield takes two hits before it pops.', apply: () => {} },
      { id: 'mirror', name: 'Mirror', desc: 'Your shield reflects the blocked hit back.', apply: () => {} },
      { id: 'aegis', name: 'Aegis', desc: 'Your shield recharges 40% faster.', apply: () => {} },
    ],
  },
  {
    // b57: the tempo lane. +15% fire rate per level while OVERDRIVE.
    id: 'fever', name: 'Fever', icon: '☄', max: 8, tint: '#b6fbca', hue: 344,
    desc: 'While OVERDRIVE: +15% firing rate.',
    up: 'Another +15% firing rate while OVERDRIVE.', // b59.102: the condition was dropped — the worst offender
    apply: (g) => { g.player.stats.overdrivePulse += 1; },
    apex: [
      { id: 'tempstorm', name: 'Temp Storm', desc: 'While OVERDRIVE: +40% to all damage you deal.', apply: () => {} },
      // FE P0 (b59.31 convergence): the OVERDRIVE lock. With Capacitor's
      // Supercharge (×2 gain) this used to make OVERDRIVE permanent and
      // delete the meter; "25% slower" keeps the synergy strong without
      // making the state a standing condition.
      { id: 'sustained', name: 'Sustained', desc: 'While OVERDRIVE: your drive fades 25% slower.', apply: () => {} },
      { id: 'pyre', name: 'Pyre', desc: 'While OVERDRIVE: your shots brand the hit (4 damage/s for 2s).', apply: () => {} },
    ],
  },
  {
    // b57: dashing arms the floor. b59.31 max 10: +60 dmg and +25px per level.
    id: 'dashbomb', name: 'Delayed Fuse', icon: '⊙', max: 8, tint: '#ffd9b6', hue: 24,
    desc: 'Your dash leaves a bomb where you were: 120 damage, 90px blast, 3s fuse.',
    up: 'Your dash bomb: +60 damage, +25px blast.', // b59.102: reads standalone
    apply: (g) => { g.player.stats.dashBomb += 1; },
    apex: [
      { id: 'artillery', name: 'Artillery', desc: '+200 bomb damage, +100px blast.', apply: () => {} },
      { id: 'shrapnel', name: 'Shrapnel', desc: 'Your bombs scatter twice as hard.', apply: () => {} },
      { id: 'timedfuse', name: 'Timed Fuse', desc: 'Your bombs blow after 1.5s instead of 3s.', apply: () => {} },
    ],
  },
  {
    // b57: the crowd lane. b59.31 max 10: hop damage 50% → 90%, a second
    // hop at L4, a third at L7.
    id: 'arc', name: 'Chain Arc', icon: '↯', max: 8, tint: '#c9e2fb', hue: 205,
    desc: 'Shots arc to the nearest creature on hit (50% damage).',
    // b59.130 (player: "just remove last bit and just write +1 hop when
    // the card is level 4 or 7"): level-aware — the +1 hop is the news
    // ONLY on the levels it lands (4 and 7); every other level says the
    // +5% alone. The LV badge shows the level the pick reaches.
    up: (lv) => (lv === 4 || lv === 7) ? 'Each arc hop hits +5% harder; +1 hop.' : 'Each arc hop hits +5% harder.',
    apply: (g) => { g.player.stats.arc += 1; },
    apex: [
      { id: 'storm', name: 'Storm', desc: 'Your arc hops one more time.', apply: () => {} },
      { id: 'chainlightning', name: 'Chain Lightning', desc: 'Every arc hop deals +40% damage.', apply: () => {} },
      { id: 'widearc', name: 'Wide Arc', desc: 'Your arc leaps 280px instead of 160px.', apply: () => {} },
    ],
  },
  {
    // b57: every shot comes back. b59.31 max 10: return leg ×1.5 → ×2.3.
    id: 'boomerang', name: 'Boomerang', icon: '↩', max: 8, tint: '#f0d9fb', hue: 285,
    desc: 'Shots curve back and strike new enemies on the way home (return leg ×1.5).',
    up: 'Shots on the way home hit 10% harder.', // b59.102: reads standalone
    apply: (g) => { g.player.stats.boomerang += 1; },
    apex: [
      { id: 'returnfire', name: 'Return Fire', desc: 'The return leg deals double its damage.', apply: () => {} },
      { id: 'twist', name: 'Twist', desc: 'Shots turn home early (22.5% of range, not 45%).', apply: () => {} },
      { id: 'hurricane', name: 'Hurricane', desc: 'The return leg flies 50% faster.', apply: () => {} },
    ],
  },
  // b59.136 (player, device: "Don't like gravity well mutation, remove"):
  // retired. The corpse-well was terrain the player made without deciding
  // to make it — a passive slow on the one stat (enemy speed) that reads
  // least on device. Its ground-control job lives on in Seismic's
  // Faultline apex (a line YOU place, on a dash you already pay for).
  // Deck: 38 → 37.
  // --- Skill set (b57): cards that pay in a player DECISION ---------------
  {
    // b59.28: the dash's wake. b59.31 max 10: +2% and +0.1s per level.
    id: 'slipstream', name: 'Slipstream', icon: '≫', max: 8, tint: '#c8f4fb', hue: 190,
    desc: 'After dashing: +30% move speed for 1.2s (+2% and +0.1s per level).',
    up: 'After dashing: +2% more move speed, 0.1s longer.', // b59.102: reads standalone
    apply: (g) => { g.player.stats.slipstream += 1; },
    apex: [
      { id: 'wakefield', name: 'Wake Field', desc: 'Inside your wake: +25% firing rate.', apply: () => {} }, // b59.147: 15 → 25 (player)
      { id: 'wakecurrent', name: 'Wake Current', desc: "While your wake is live, creatures near your last dash's path are pulled toward that path.", apply: () => {} }, // b59.147: replaces Long Wake (the trail pull, player design)
      { id: 'slipgate', name: 'Slip Gate', desc: 'Your wake lasts 2× longer.', apply: () => {} }, // b59.147: the flat +1s is a clean 2× (player)
    ],
  },
  {
    // b57: kiting is a damage source. b59.31 max 10: +75% scaling per level.
    id: 'range', name: 'Long Shot', icon: '↔', max: 8, tint: '#c9fbf2', hue: 165,
    desc: 'Shots hit harder the farther they fly (+100% at 600px).',
    up: 'Far shots gain +75% more bonus damage.', // b59.102: reads standalone
    apply: (g) => { g.player.stats.range += 1; },
    apex: [
      { id: 'sniper', name: 'Sniper', desc: 'Long Shot adds +300% at range.', apply: () => {} },
      { id: 'longfuse', name: 'Long Fuse', desc: 'All your shots live 35% longer.', apply: () => {} },
      { id: 'longbarrel', name: 'Long Barrel', desc: 'Shots grow the farther they fly: 50% larger at 600px.', apply: () => {} }, // b59.150: replaces Overwatch (the kiting build hits bigger, not faster)
    ],
  },
  // --- b59.31 (player): the 10-card expansion -----------------------------
  {
    // b59.31 (player): passive tier — the mote-reach stat lane. The
    // player's one explicit "half" call: +20px, half the old active's +40
    // (mote reach is the one stat whose step the player sized down).
    id: 'motecall', name: 'Mote Call', icon: '✴', max: 5, tint: '#b6f3e2', hue: 185,
    desc: 'Mote pull range +20px.',
    up: 'Pull range +20px.',
    apply: (g) => { g.player.stats.magnet += 20; },
    passive: true,
  },
  {
    // b59.44 — replaces Slow Mending (the flat-regen card, which clashed
    // with Sap). The PROXIMITY lane: the anti-Long-Shot. The deck rewards
    // distance and kill-streaks; this rewards letting the swarm come to
    // you. It is a FIELD, not a shot: it applies to everything you deal
    // within range, from level 1, Warden included — the Warden is a
    // contact creature you brawl up close, so the field already covers it
    // and there is no reason to special-case the boss. No card text names
    // the Warden (the desc is the universal mechanical line).
    id: 'presence', name: 'Presence', icon: '❍', max: 8, tint: '#c9fbd9', hue: 140,
    desc: 'Creatures within 140px of you take +12% damage from you.',
    up: 'Creatures within 140px take +12% more damage from you.', // b59.102: reads standalone
    apply: (g) => { g.player.stats.presence += 1; },
    apex: [
      { id: 'haze', name: 'Haze', desc: 'Creatures in range are also slowed 10%.', apply: () => {} },
      { id: 'conduct', name: 'Conduct', desc: 'Your shots on creatures in range feed +1 drive.', apply: () => {} },
      { id: 'halo', name: 'Halo', desc: 'Your range grows to 220px.', apply: () => {} },
    ],
  },
  {
    // b59.31 (player): passive tier — the move-speed stat lane.
    id: 'stride', name: 'Swift Stride', icon: '⌁', max: 5, tint: '#baf0fb', hue: 195, // b59.31 FE: ≫ was Slipstream's
    desc: '+6% move speed.',
    up: '+6% move speed.',
    apply: (g) => { g.player.stats.speed += CFG.player.speed * 0.06; },
    passive: true,
  },
  {
    // b59.31 (player): the dash as GROUND CONTROL. The old Hyper Rounds is
    // retired (shot speed was unfeelable in an auto-aim game — FE cut).
    id: 'seismic', name: 'Seismic Dash', icon: '∿', max: 8, tint: '#f6d6b6', hue: 28,
    desc: 'Your dash sends a shockwave: creatures within 120px take 1× shot damage and are slowed 35% for 1s.',
    up: 'Your dash shockwave: +8px radius, +2% slow.', // b59.102: reads standalone
    apply: (g) => { g.player.stats.seismic += 1; },
    apex: [
      { id: 'stomp', name: 'Stomp', desc: 'The wave also stuns creatures for 0.35s.', apply: () => {} },
      { id: 'faultline', name: 'Faultline', desc: 'The wave leaves a crack line through your position (2s): creatures crossing it take 1× shot damage.', apply: () => {} }, // b59.136 (player picked the name): replaces Shatter, which retired with Gravity Well
      { id: 'tremor', name: 'Tremor', desc: 'Creatures hit by the wave take +10% damage from you per wave hit (up to 3 stacks, 2s).', apply: () => {} },
    ],
  },
  {
    // b59.31 (player): HP as a fuel gauge. The lower you burn, the hotter
    // you hit — the risk build the pool never had.
    id: 'furnace', name: 'Bloodfurnace', icon: '▼', max: 8, tint: '#ffb6b6', hue: 4,
    desc: 'Below half HP: +12% damage per level, scaled by how low you are (full at empty).',
    up: '+12% more damage below half HP.', // b59.102: reads standalone
    apply: (g) => { g.player.stats.furnace += 1; },
    apex: [
      { id: 'gambit', name: 'Gambit', desc: 'While the furnace is lit (below half HP): kills heal you 4.', apply: () => {} },
      { id: 'emberdash', name: 'Ember Dash', desc: 'While the furnace is lit: your dash strikes for 2× your shot.', apply: () => {} }, // b59.127: re-based (the base dash hit is retired)
      { id: 'lastflame', name: 'Last Flame', desc: 'Crossing below half HP: burst 1× shot damage at creatures within 100px, and refund 2 drive.', apply: () => {} },
    ],
  },
  {
    // Crit power: what a crit DOES once the crit lands.
    id: 'executioner', name: 'Executioner', icon: '✵', max: 8, tint: '#fbb6c8', hue: 340,
    desc: '+50% crit damage.',
    up: '+50% crit damage.',
    apply: (g) => { g.player.stats.critDmg += 0.5; },
    apex: [
      { id: 'overclock', name: 'Overclock', desc: 'While OVERDRIVE: +15% crit chance.', apply: () => {} },
      { id: 'reaper', name: 'Reaper', desc: 'Crits apply your Finisher bonus again.', needs: 'finisher', apply: () => {} },
      { id: 'stun', name: 'Stun', desc: 'Crits stun the target for 0.3s.', apply: () => {} },
    ],
  },
  {
    // Reduction: the damage-taken lane the pool never had.
    id: 'plating', name: 'Ablative Plating', icon: '▣', max: 8, tint: '#e8e2fb', hue: 255,
    desc: 'Take 6% less damage from all sources (80% cap).',
    up: '−6% damage taken.',
    apply: (g) => { g.player.stats.armor += 0.06; },
    apex: [
      { id: 'shard', name: 'Shard', desc: 'Your plating reflects 20% of the blocked damage back.', apply: () => {} },
      { id: 'secondskin', name: 'Second Skin', desc: 'While your Ward is up: your plating doubles.', needs: 'ward', apply: () => {} },
      { id: 'molten', name: 'Molten Core', desc: 'Below 25% HP: +15% plating, and attackers burn.', apply: () => {} },
    ],
  },
  {
    // Meta-economy: the rate of the whole run. b59.97 (player: "xp
    // mutation should be passive card lower max level and no split
    // choice"): the XP lane moves to the PASSIVE TIER (max 5, no branch)
    // — "more XP" is a pure-stat read and doesn't need an identity. The
    // three apexes (Compound / Overstudy / Echo) retire with the branch;
    // their sim hooks are cut in game.js.
    id: 'hoard', name: 'Knowledge Hoard', icon: '❖', max: 5, tint: '#f6ffd6', hue: 60,
    desc: '+8% XP from all sources.',
    up: '+8% XP.',
    // b59.157 (player ruling: percentages add): +8%/level is ADDITIVE off the
    // base (xpMult 1) — five levels is ×1.40, not ×1.08^5 = ×1.469.
    apply: (g) => { g.player.stats.xpMult = 1 + 0.08 * Math.max(1, g.mutCount.hoard || 0); },
    passive: true,
  },
  {
    // Meter fuel: the kill's glow feed.
    id: 'capacitor', name: 'Drive Capacitor', icon: '◍', max: 8, tint: '#fff0b6', hue: 48,
    desc: 'Kills feed +15% more drive.',
    up: '+15% more drive per kill.',
    apply: (g) => { g.player.stats.glowMult += 0.15; },
    apex: [
      { id: 'supercharge', name: 'Supercharge', desc: 'While OVERDRIVE: drive from kills ×2.', apply: () => {} },
      { id: 'bank', name: 'Bank', desc: 'Your drive meter holds 20 more.', apply: () => {} },
      { id: 'feed', name: 'Feed', desc: 'While OVERDRIVE: your drive mends 1 HP/s.', apply: () => {} },
    ],
  },
  {
    // Control: the shot as a body-mover.
    id: 'repulse', name: 'Repulsor Rounds', icon: '⊕', max: 8, tint: '#d0c9fb', hue: 260,
    desc: 'Landed shots push creatures back (+60 push per level).',
    up: 'Landed shots push creatures +60 more.', // b59.102: reads standalone
    apply: (g) => { g.player.stats.knockback += 60; },
    apex: [
      { id: 'bulldoze', name: 'Bulldoze', desc: 'Your push is ×2 against the big ones (husks).', apply: () => {} },
      { id: 'riot', name: 'Riot', desc: 'For 0.5s after a kill: your push is ×3.', apply: () => {} },
      { id: 'skitter', name: 'Skitter', desc: 'A pushed creature at the arena rim slams the wall for 12 splash damage.', apply: () => {} },
    ],
  },
  {
    // Rhythm: the kill-streak as a damage engine.
    id: 'momentum', name: 'Kill Momentum', icon: '✺', max: 8, tint: '#ffd9c9', hue: 18,
    desc: '+4% damage per live kill-streak stack (max 10; stacks fade 2s after the last kill).',
    up: 'Each kill-streak stack hits +4% harder.', // b59.102: reads standalone
    apply: (g) => { g.player.stats.momentum += 1; },
    apex: [
      { id: 'frenzy', name: 'Frenzy', desc: 'At max stacks: +25% firing rate for 3s.', apply: () => {} },
      { id: 'berserk', name: 'Berserk', desc: 'At max stacks: take 20% less damage for 3s.', apply: () => {} },
      { id: 'echo', name: 'Echo Kill', desc: 'As your stacks fall, they detonate in a 120px ring.', apply: () => {} },
    ],
  },
];

// The deep's cards (R37, b59.31 recurring): ten max-1 rule-inversions,
// offered every 4th Warden kill (three of the not-yet-held + decline) —
// strategy-reshaping, not stat-scaling. Beacon floor band 316-344°. They
// never enter the level-up pool and keep their max-1 identity (b59.31
// grew the set from three to nine, b59.32 added the tenth — Simulacrum;
// the offer recurs, the identity holds).
export const DEEP_CARDS = [
  {
    id: 'crown', name: 'Wadded Shot', icon: '❂', hue: 322, tint: '#b6fbc9', // the deep band (316–344°) holds — the beacon floor still telegraphs it
    // b59.112 (player: "group all your projectiles into one big one that
    // does 2x damage (the sum of them all) and has size equal to the sum of
    // their size (includes the projectiles from the fan shot and homing) —
    // call it Wadded Shot"): it takes the deep slot — Nova Crown is retired
    // (it replaced your gun; the player cut that lane), and the held
    // Cooked Rounds (b59.101, never shipped) is retired by it. The gun
    // STAYS: every salvo FUSES into a single round carrying 2× the sum of
    // all its shots' damage (fan + homing) at the sum of their sizes.
    // More shots = a bigger round (Split feeds it, Seekers ride in).
    desc: 'Your shots wad into one: a single round carries 2× the combined damage, at the sum of all their size.',
    apply: (g) => { g.player.stats.wadded = 1; },
  },
  {
    id: 'remembered', name: 'Remembered', icon: '∞', hue: 336, tint: '#c6fbc4',
    desc: 'You shatter, not die — 3× per run, burning all your drive.',
    apply: (g) => { g.player.stats.remembered = 1; g.player.shattersLeft = CFG.deep.shatters; },
  },
  {
    id: 'hardlight', name: 'Undying Drive', icon: '◈', hue: 318, tint: '#aefbbc',
    desc: 'Your drive never fades: kills feed it +2. Spend it freely.',
    apply: (g) => { g.player.stats.hardlight = 1; },
  },
  {
    // b59.31 (player): the dash-nova is DEEP-weight, not pool-weight — a
    // detonating dash is the late-run rule inversion, not a level-1 pick.
    id: 'novastep', name: 'Nova Step', icon: '➤', hue: 330, tint: '#bdfbc0', // b59.31 FE: ☄ was Fever's
    desc: 'Your dash detonates: everything nearby is struck for 6× your shot.',
    apply: (g) => { g.player.stats.novaStep = 1; },
  },
  // b59.31 (player): the deep grows to NINE — the offer returns every 4th
  // Warden kill, drawing three of the not-yet-held cards.
  {
    // The domino: kills become ammo. Chains (Split, Detonnator, Finisher
    // chip-downs) cascade into board-clearing novas.
    id: 'deadfall', name: 'Deadfall', icon: '❊', hue: 326, tint: '#b9fbc6',
    desc: 'Every creature you kill detonates: 2× your shot strikes everything within 80px.',
    apply: (g) => { g.player.stats.deadfall = 1; },
  },
  {
    // The rhythm build's capstone: the beacon — the game's core verb — made
    // permanent. Once lit, it is yours until the run ends.
    id: 'relentless', name: 'Relentless', icon: '⌗', hue: 334, tint: '#c2fbc3',
    desc: 'Your kill-streak beacon never goes out — not to time, not to hits.',
    apply: (g) => { g.player.stats.relentless = 1; },
  },
  {
    // Thematically locked to the Warden-kill trigger: the boss becomes the
    // buff. Every Warden fight is a surge instead of a tax.
    id: 'wardrum', name: 'War Drum', icon: '⚑', hue: 319, tint: '#aefbbc',
    desc: 'While a Warden lives: +50% damage, +25% move speed.',
    apply: (g) => { g.player.stats.warDrum = 1; },
  },
  {
    // The Bleeder cluster's (Furnace, Thirst, Molten) final spike, with
    // Remembered as the safety net.
    id: 'deaththroes', name: 'Death Throes', icon: '†', hue: 340, tint: '#cdfbc0',
    desc: 'Below 10% HP: +100% damage, +30% fire rate.',
    apply: (g) => { g.player.stats.deathThroes = 1; },
  },
  {
    // The player's idea, b59.31: the bargain. The world runs on half a
    // soul — every creature's HP halves (future Wardens included), and so
    // does yours. Ratio-based cards (Finisher, Furnace, Death Throes)
    // read the wounded world harder; the price is a shorter fuse.
    id: 'bargain', name: "Trickster's Bargain", icon: '☯', hue: 328, tint: '#bffbc4',
    desc: 'The world runs on half a soul: every creature — including you — has half the HP, and your max-HP growth runs at half rate. Forever.',
    apply: (g) => {
      const p = g.player;
      p.stats.bargain = 1;
      const ec = p.echo && p.echo.alive ? p.echo : null;
      // b59.131 (player: "also half the efficacy of all health increases
      // (already taken and future)"): the gains the pool has collected
      // run at half efficacy — the pool loses HALF its collected gains
      // (p.hpGain, tracked by Chitin), and the soul-half below then
      // takes its half of what's left. Future Chitin picks check
      // p.stats.bargain. The bargain is one-shot, so the retroactive
      // fold runs once.
      // b59.132 (device: "the half-life deep card + simulacrum doesn't
      // give each simulacrum half health as it should"): the fold and
      // the soul-half act on the WHOLE pool — main + echo together —
      // then the pool re-splits. The b59.131 fold hit only the main, so
      // a Simulacrum picked before the bargain left the echo carrying
      // the folded-away growth (35/45, not 35/35).
      const gain = (p.hpGain || 0) + (ec ? (ec.hpGain || 0) : 0);
      const fold = Math.floor(gain * 0.5);
      const surv = gain - fold; // = ceil(gain/2): the gains that survive
      const half = Math.ceil((p.maxHp + (ec ? ec.maxHp : 0) - fold) * 0.5);
      p.maxHp = ec ? Math.ceil(half / 2) : half;
      p.hpGain = ec ? Math.ceil(surv / 2) : surv;
      p.hp = Math.min(p.hp, Math.ceil(p.hp * 0.5));
      p.hp = Math.min(p.hp, p.maxHp); // the gain-fold can leave a full pool over the shrunken max
      // b59.32: the bargain reaches the second body too — the world is
      // wounded, and so are both of you (its pool is the floor half of
      // the re-folded total, its gains the floor half of the survivors).
      if (ec) {
        ec.maxHp = half - p.maxHp;
        ec.hpGain = surv - p.hpGain;
        ec.hp = Math.min(ec.hp, Math.ceil(ec.hp * 0.5));
        ec.hp = Math.min(ec.hp, ec.maxHp);
      }
      for (const e of g.enemies) {
        e.maxHp = Math.ceil(e.maxHp * 0.5);
        e.hp = Math.min(e.hp, Math.ceil(e.hp * 0.5));
        e.bargained = true;
      }
    },
  },
  {
    // b59.32 (player): the tenth deep card. You are two — a second body
    // beside you with its own pool, its own aim (it hunts its own nearest
    // threat), its own wounds. When a body falls, the other lives on: the
    // main falls → the echo is promoted (keeps its own pool); the echo
    // falls → it's gone. Both fall → the run ends.
    id: 'simulacrum', name: 'Simulacrum', icon: '⧉', hue: 324, tint: '#b8fbc6',
    // b59.32 FE P2-1: "lives on" alone reads as a backup body (Second Wind
    // trained the eye). The clause says the price out loud: the survivor
    // keeps ITS half — a body lost is toughness lost, forever.
    desc: 'A second you stands beside you — split health, its own aim and wounds. The survivor keeps the half it carries.', // b59.50 (device: the long descs scrolled the deep screen) — 152 → 108, the b59.32 FE price clause kept
    apply: (g) => {
      const p = g.player, E = CFG.deep.simulacrum;
      p.stats.simulacrum = 1;
      const oMax = p.maxHp, oHp = p.hp;
      p.maxHp = Math.ceil(oMax / 2);
      p.hp = Math.min(oHp, Math.ceil(oHp / 2));
      // b59.131: the split halves the main's pool, so its COLLECTED
      // GAINS halve with it (the bargain's retroactive fold reads this).
      // b59.132: the ECHO carries the floor half of the gains too — the
      // bargain's whole-pool fold (main + echo) reads both, so the fold
      // is even across the pair.
      const gTotal = p.hpGain || 0;
      p.hpGain = Math.ceil(gTotal * 0.5);
      // b59.32 QA B4: picking at exactly 1 HP leaves the remainder at 0 —
      // a body can't stand on 0, so it simply isn't born (the pool still
      // splits; the card's promise is durability, and you had 1).
      const eHp = Math.max(0, oHp - p.hp);
      p.echo = {
        x: p.x + E.offset, y: p.y,
        maxHp: oMax - p.maxHp,       // the floor half — the total is preserved
        hp: eHp,                     // the remainder of current HP
        hpGain: gTotal - p.hpGain,   // the floor half of the collected gains
        fireT: 0, hurtT: 0, invuln: p.invuln, alive: eHp > 0,
      };
      // b59.32 FE P0-2: the first appearance IS the moment. The deep's
      // own voice, a flash, and one burst per body as the pair separates —
      // "you are two" said in light, not in the HUD.
      g.flash(0.25, '#cfeaff');
      burst(g, p.x, p.y, CFG.palette.player, 14, 200, 0.5);
      burst(g, p.x + E.offset, p.y, E.tint, 14, 200, 0.5);
      g.audio.play('deep');
    },
  },
  {
    // b59.33 (player): the ELEVENTH deep card. A dash leaves a 1-second
    // window to dash again — a free second phase. The cooldown runs normally
    // during the window (skipping it costs nothing); chaining it restarts the
    // cooldown. One follow-up per dash — no infinite chaining.
    id: 'afterstep', name: 'Afterstep', icon: '≫', hue: 321, tint: '#b3fbc9',
    desc: 'A dash leaves 1 second to dash again — a free second phase. Chaining it restarts your cooldown.',
    apply: (g) => { g.player.stats.afterstep = 1; },
  },
  {
    // b59.127 (player): the dash's price. The base dash is a pure phase
    // (the base 1.5× contact hit retires this same build) — this card
    // replaces the dash's i-frames with a 50/50 exchange: while dashing,
    // the body takes half of body contact, and the creature it touches
    // takes the other half. Shots and zones still can't touch a dashing
    // body (the dash keeps its i-frames against everything but bodies).
    // The Warden dive is the set piece: its body contact is the loudest
    // number in the game (12 base, +0.2/depth, ×2.5 breakdown ramp), so
    // the dive trades a quarter of the pool for a full shot — and the
    // knife sharpens as the fight goes on.
    id: 'deepslam', name: 'Deep Slam', icon: '⚔', hue: 322, tint: '#b4fbc7',
    desc: 'Your dash is no longer invincible: while dashing you take 50% of body contact, and the creature you touch takes the other 50%.',
    apply: (g) => { g.player.stats.deepSlam = 1; },
  },
  {
    // b59.131 (player): the THIRTEENTH deep card. The build is unwritten:
    // every mutation selected so far — the level-up picks AND the apexes
    // they branched into — is undone, and the deck deals out 1.5× the
    // count at random (automatic: the re-roll doesn't ask; card maxes
    // hold; a card that climbs to 8 in the deal auto-resolves a random
    // apex). Deep cards are a separate commitment — they survive the
    // unwind, as do position/level/XP/echo. The run is yours; the build
    // is the trickster's. The deal runs the live deck's own machine
    // (rollOptions: weighted + the coherence nudge), so the random hand
    // leans coherent like a normal run.
    id: 'reroll', name: 'The Re-Roll', icon: '⤨', hue: 276, tint: '#e3c4fb',
    desc: 'Your build is unwritten: every mutation you took, apexes too, is undone — the deck re-deals 1.5× as many at random.',
    apply: (g) => g.rerollBuild(),
  },
  {
    // b59.148 (player): the FOURTEENTH deep card. The burning dash trail:
    // the dash's path lingers 4s as a burning line — a DoT on whatever
    // stands in it (1× shot per second: decent, not crazy), Warden-exempt
    // (the dash-line convention). Composes with Wake Current (the current
    // drags creatures onto the line the embers burn) and Faultline (both
    // lines run the dash's axis).
    id: 'emberwake', name: 'Emberwake', icon: '≋', hue: 338, tint: '#cbfbc0',
    desc: 'Your dash leaves a burning trail (4s): creatures on it take 1× shot damage per second.',
    apply: (g) => { g.player.stats.emberwake = 1; },
  },
];

// Always-available fallback so a run can never dead-end.
const RAD = {
  id: 'radiance', name: 'Vigor', icon: '✺', max: Infinity,
  desc: 'Flare up: heal 50 HP.',
  apply: (g) => { g.player.hp = Math.min(g.player.maxHp, g.player.hp + 50); },
};

export function rollOptions(game, count = 3) {
  // All 36 cards are in the pool from run 1 (R36: the Lumen gate is gone).
  // Weighted pick: a card you already own (any level below its max) rolls at 1.5x
  // — the build nudges toward coherence without railroading.
  const available = MUTATIONS.filter((m) => (game.mutCount[m.id] || 0) < m.max);
  const weight = (m) => ((game.mutCount[m.id] || 0) > 0 ? 1.5 : 1);
  const pool = shuffle(available.slice());
  const picks = [];
  while (picks.length < count && pool.length) {
    let total = 0;
    for (const m of pool) total += weight(m);
    let r = Math.random() * total;
    let idx = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      r -= weight(pool[i]);
      if (r <= 0) { idx = i; break; }
    }
    picks.push(pool[idx]);
    pool.splice(idx, 1); // without replacement: 3 distinct cards
  }
  while (picks.length < count) picks.push(RAD); // pad with fallback (late-run: most cards maxed)
  return picks.slice(0, count);
}

export function applyMutation(game, m) {
  game.mutCount[m.id] = (game.mutCount[m.id] || 0) + 1;
  game.lastMut = m.id;
  m.apply(game);
  game.audio.play('upgrade');
}
