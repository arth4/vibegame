// mutations.js — the upgrade cards picked on level-up. Pure data + apply.
//
// b59.31 (player) — the card overhaul:
//   * UNIVERSAL TEXT. The themed NAME is the only per-world bit (flavor.js);
//     `desc`/`up` state WHAT THE CARD DOES mechanically, identically in every
//     world. Read the line alone and you know the effect — the title is
//     flavour, never meaning.
//   * EVERY CARD RUNS TO LEVEL 10. Levels 1–9 are the card's normal scaling
//     (`apply`, called per pick). The 10th pick does NOT apply a 10th
//     increment — it opens the 3-way APEX screen. Picking an apex is the
//     level-10 upgrade: mutually exclusive, permanent, the card leaves the
//     pool at 10. The apex is designed for SYNERGY with the other cards —
//     the three choices each point a specific build.
//   * 36 cards: the original 26 + 10 new lanes (economy, sustain, mobility,
//     shot tempo, crit power, reduction, XP, meter fuel, control, kill rhythm).
//
// Apex entries: { id, name, desc, apply } — `apply` is a no-op when the whole
// effect lives in a sim hook keyed on the apex id (game.js / entities.js).

import { shuffle } from './util.js';
import { CFG } from './config.js';

export const MUTATIONS = [
  {
    id: 'beam', name: 'Focal Beam', icon: '✷', max: 10, tint: '#fafbb6', hue: 92,
    desc: '+30% shot damage.',
    up: 'Another +30% shot damage.',
    apply: (g) => { g.player.stats.damage *= 1.3; },
    apex: [
      { id: 'surge', name: 'Surge', desc: '+200% shot damage.', apply: (g) => { g.player.stats.damage *= 3; } },
      { id: 'piercinglight', name: 'Piercing Light', desc: 'Shots pass through +2 creatures.', apply: (g) => { g.player.stats.pierce += 2; } },
      { id: 'overcharge', name: 'Overcharge', desc: 'While OVERDRIVE: +50% to all damage you deal.', apply: () => {} },
    ],
  },
  {
    id: 'rapid', name: 'Rapid Pulse', icon: '≋', max: 10, tint: '#f4fbb6', hue: 108,
    desc: '+20% firing rate.',
    up: 'Another +20% firing rate.',
    apply: (g) => { g.player.stats.fireRate *= 1.2; },
    apex: [
      { id: 'staccato', name: 'Staccato', desc: '+100% firing rate.', apply: (g) => { g.player.stats.fireRate *= 2; } },
      { id: 'doublepulse', name: 'Double Pulse', desc: '+1 projectile per volley.', apply: (g) => { g.player.stats.projCount += 1; } },
      { id: 'heat', name: 'Heat', desc: 'While OVERDRIVE: your firing rate is ×2.', apply: () => {} },
    ],
  },
  {
    id: 'split', name: 'Split Shot', icon: '⋈', max: 10, tint: '#effbb6', hue: 124,
    desc: '+1 projectile per volley.',
    up: '+1 projectile per volley.',
    apply: (g) => { g.player.stats.projCount += 1; },
    apex: [
      { id: 'volley', name: 'Volley', desc: '+2 projectiles per volley.', apply: (g) => { g.player.stats.projCount += 2; } },
      { id: 'tight', name: 'Tight Fan', desc: 'Your volley fans 60% tighter.', apply: () => {} },
      { id: 'heavy', name: 'Heavy Rounds', desc: 'Each shot deals +25% damage.', apply: (g) => { g.player.stats.damage *= 1.25; } },
    ],
  },
  {
    id: 'pierce', name: 'Piercing Shot', icon: '→', max: 10, tint: '#e9fbb6', hue: 142,
    desc: 'Shots pass through +1 creature.',
    up: 'Shots pass through +1 more creature.',
    apply: (g) => { g.player.stats.pierce += 1; },
    apex: [
      { id: 'railgun', name: 'Railgun', desc: 'Shots pass through +3 creatures.', apply: (g) => { g.player.stats.pierce += 3; } },
      { id: 'keelhaul', name: 'Keelhaul', desc: 'A piercing shot hits each successive creature 30% harder.', apply: () => {} },
      { id: 'longblade', name: 'Long Blade', desc: 'Shots deal +40% damage.', apply: (g) => { g.player.stats.damage *= 1.4; } },
    ],
  },
  {
    id: 'oversize', name: 'Heavy Shot', icon: '◉', max: 10, tint: '#effbb6', hue: 124,
    desc: 'Shot size +35%, shot damage +8%.',
    up: 'Shot size +35%, shot damage +8%.',
    apply: (g) => { g.player.stats.projRadius *= 1.35; g.player.stats.damage *= 1.08; },
    apex: [
      { id: 'sledge', name: 'Sledge', desc: '+200% shot damage.', apply: (g) => { g.player.stats.damage *= 3; } },
      { id: 'quake', name: 'Quake', desc: 'Landed shots push the creature back.', apply: () => {} },
      { id: 'dense', name: 'Dense Core', desc: 'Shots pass through +1 creature.', apply: (g) => { g.player.stats.pierce += 1; } },
    ],
  },
  {
    id: 'phase', name: 'Swift Phase', icon: '⇶', max: 10, tint: '#b7fbb6', hue: 286,
    desc: 'Dash cooldown −15%.',
    up: 'Dash cooldown −15% again.',
    apply: (g) => { g.player.stats.dashCdMax *= 0.85; },
    apex: [
      { id: 'blur', name: 'Blur', desc: 'Dash cooldown −50%.', apply: (g) => { g.player.stats.dashCdMax *= 0.5; } },
      { id: 'rephase', name: 'Rephase', desc: 'Each dash makes you untouchable for 0.4s.', apply: () => {} },
      { id: 'drift', name: 'Drift', desc: '+15% move speed.', apply: (g) => { g.player.stats.speed *= 1.15; } },
    ],
  },
  {
    id: 'bulwark', name: 'Chitin', icon: '⛨', max: 10, tint: '#bdfbb6', hue: 268,
    desc: '+25% max HP, and heal 25.',
    up: '+25% max HP, and heal 25.',
    apply: (g) => { const p = g.player; p.maxHp = Math.round(p.maxHp * 1.25 + 10); p.hp = Math.min(p.maxHp, p.hp + 25); },
    apex: [
      { id: 'fortress', name: 'Fortress', desc: '+200% max HP (and heal half of it).', apply: (g) => { const p = g.player; p.maxHp = Math.round(p.maxHp * 3); p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * 0.5)); } },
      { id: 'mendskin', name: 'Mending Skin', desc: 'Regenerate +2 HP/s.', apply: (g) => { g.player.stats.regen += 2; } },
      { id: 'unbreakable', name: 'Unbreakable', desc: 'Take 15% less damage from all sources.', apply: (g) => { g.player.stats.armor += 0.15; } },
    ],
  },
  {
    id: 'leech', name: 'Sap', icon: '⌬', max: 10, tint: '#d0fbb6', hue: 214,
    desc: 'Heal 8% of the damage you deal.',
    up: 'Lifesteal +8%.',
    apply: (g) => { g.player.stats.lifesteal += 0.08; },
    apex: [
      { id: 'drain', name: 'Drain', desc: '+40% lifesteal.', apply: (g) => { g.player.stats.lifesteal += 0.4; } },
      { id: 'thirst', name: 'Thirst', desc: 'The lower your HP, the deeper you drain (up to ×4 at empty).', apply: () => {} },
      { id: 'heartseed', name: 'Heartseed', desc: '+25% max HP, and heal 25.', apply: (g) => { const p = g.player; p.maxHp = Math.round(p.maxHp * 1.25 + 10); p.hp = Math.min(p.maxHp, p.hp + 25); } },
    ],
  },
  {
    id: 'crit', name: 'Critical Flash', icon: '✦', max: 10, tint: '#e2fbb6', hue: 160,
    desc: '+15% crit chance (crits deal 200%).',
    up: '+15% crit chance.',
    apply: (g) => { g.player.stats.crit = Math.min(1, g.player.stats.crit + 0.15); },
    apex: [
      { id: 'surekill', name: 'Surekill', desc: '+30% crit chance.', apply: (g) => { g.player.stats.crit = Math.min(1, g.player.stats.crit + 0.3); } },
      { id: 'focus', name: 'Focus', desc: 'Crits deal +100% more damage (crit damage +1).', apply: (g) => { g.player.stats.critDmg += 1; } },
      { id: 'luckyshot', name: 'Lucky Shot', desc: 'A landed crit readies your dash.', apply: () => {} },
    ],
  },
  {
    id: 'seeker', name: 'Seeker Bolt', icon: '➳', max: 10, tint: '#dcfbb6', hue: 178,
    desc: 'Also fire 1 homing bolt per volley (full damage, slower).',
    up: '+1 homing bolt per volley.',
    apply: (g) => { g.player.stats.seeker += 1; },
    apex: [
      { id: 'swarm', name: 'Swarm', desc: '+3 homing bolts per volley.', apply: (g) => { g.player.stats.seeker += 3; } },
      { id: 'hunter', name: 'Hunter', desc: 'Homing bolts deal double damage.', apply: () => {} },
      { id: 'lockon', name: 'Lock On', desc: 'Homing bolts acquire targets at double range.', apply: () => {} },
    ],
  },
  {
    id: 'aoe', name: 'Detonator', icon: '✹', max: 10, tint: '#d6fbb6', hue: 196,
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
    id: 'thorns', name: 'Thorns', icon: '◬', max: 10, tint: '#bdfbb6', hue: 268,
    desc: 'Reflect 30% of contact damage.',
    up: 'Reflect +30%.',
    apply: (g) => { g.player.stats.thorns += 0.3; },
    apex: [
      { id: 'porcupine', name: 'Porcupine', desc: 'Reflect 150% more contact damage.', apply: (g) => { g.player.stats.thorns *= 5; } },
      { id: 'barbs', name: 'Barbs', desc: 'Heal 25% of the damage you reflect.', apply: () => {} },
      { id: 'spines', name: 'Spines', desc: 'Take 15% less damage from all sources.', apply: (g) => { g.player.stats.armor += 0.15; } },
    ],
  },
  {
    // b57: the killing blow. Wounded creatures take +75%/level.
    id: 'finisher', name: 'Finisher', icon: '✂', max: 10, tint: '#b6fbc0', hue: 316,
    desc: 'Creatures below half HP take +75% damage from you.',
    up: '+75% to the wounded.',
    apply: (g) => { g.player.stats.finisher += 1; },
    apex: [
      { id: 'execution', name: 'Execution', desc: 'The wounded take +300% damage from you.', apply: (g) => { g.player.stats.finisher += 4; } },
      { id: 'hunger', name: 'Hunger', desc: 'The wounded band widens: creatures below 75% HP.', apply: () => {} },
      { id: 'mercy', name: 'Mercy', desc: '+10% lifesteal.', apply: (g) => { g.player.stats.lifesteal += 0.1; } },
    ],
  },
  {
    // b59.31 max 10: the glow cost drops 20 → 12, the burn widens +4px and
    // hits +0.25× per level (CFG.flareDash).
    id: 'flaredash', name: 'Flare Dash', icon: '✸', max: 10, tint: '#b6fbca', hue: 344,
    desc: 'With 40+ glow: your dash blazes wide and hits for 4× shot damage. Costs 20 glow (−1 per level).',
    up: 'Wider burn, cheaper, hotter.',
    apply: (g) => { g.player.stats.dashFlare += 1; },
    apex: [
      { id: 'inferno', name: 'Inferno', desc: 'Your flare burns twice as hot.', apply: () => {} },
      { id: 'embers', name: 'Embers', desc: 'Your flare reaches 40px wider.', apply: () => {} },
      { id: 'kindle', name: 'Kindle', desc: 'Every dash is a flare — it costs no glow.', apply: () => {} },
    ],
  },
  {
    // R36: the kill is the beat. b59.31 max 10: first-kill hold 0.08s +
    // 0.02s/level, halved per chained kill (1.5s window).
    id: 'slowlight', name: 'Slow Time', icon: '✱', max: 10, tint: '#d6fbb6', hue: 196,
    desc: 'Every kill holds the world for a beat; chained kills hold less.',
    up: 'Kills hold a beat longer.',
    apply: (g) => { g.player.stats.slowLight += 1; },
    apex: [
      { id: 'keeper', name: 'Timekeeper', desc: 'Kills hold the world 0.1s longer.', apply: () => {} },
      { id: 'spree', name: 'Spree', desc: 'Your kill chain lasts 3s instead of 1.5s.', apply: () => {} },
      { id: 'deephold', name: 'Deep Hold', desc: 'Chained kills fade more slowly.', apply: () => {} },
    ],
  },
  {
    // b57: a damage-over-time lane. b59.31 max 10: 4 dps/level for 2s.
    id: 'scorch', name: 'Scorch', icon: '♨', max: 10, tint: '#e2fbb6', hue: 160,
    desc: 'Shots apply a burn: 4 damage/s per level, for 2s.',
    up: 'The burn burns hotter.',
    apply: (g) => { g.player.stats.scorch += 1; },
    apex: [
      { id: 'inferno', name: 'Inferno', desc: 'The burn deals double damage.', apply: () => {} },
      { id: 'smoulder', name: 'Smoulder', desc: 'The burn runs twice as long (4s).', apply: () => {} },
      { id: 'spread', name: 'Spread Flame', desc: 'A creature that dies while burning passes the brand to 3 nearby.', apply: () => {} },
    ],
  },
  {
    // b59.31 max 10: the OVERDRIVE kill refund grows +3 → +11 across levels.
    id: 'blackfeast', name: 'Gilded Feast', icon: '◑', max: 10, tint: '#b6fbc5', hue: 330,
    desc: 'While OVERDRIVE: kills refund +3 glow (+1 more per level).',
    up: '+1 more glow per kill.',
    apply: (g) => { g.player.stats.blackFeast += 1; },
    apex: [
      { id: 'gorged', name: 'Gorged', desc: '+6 more glow per kill while OVERDRIVE.', apply: () => {} },
      { id: 'feastfrenzy', name: 'Feast Frenzy', desc: 'While OVERDRIVE: +25% firing rate.', apply: () => {} },
      { id: 'goldvein', name: 'Gold Vein', desc: 'While OVERDRIVE: motes feed +1 extra glow.', apply: () => {} },
    ],
  },
  {
    // b59.31 max 10: revive HP 50% + 5%/level.
    id: 'lastlight', name: 'Second Wind', icon: '❂', max: 10, tint: '#c3fbb6', hue: 250,
    desc: 'Once: dying at 50+ glow burns it all and revives you at 50% HP (+5% per level).',
    up: 'You revive fuller.',
    apply: (g) => { g.player.stats.lastLight += 1; },
    apex: [
      { id: 'rekindle', name: 'Rekindle', desc: 'You revive 25% fuller.', apply: () => {} },
      { id: 'phoenix', name: 'Phoenix Flare', desc: 'Your re-light nuke reaches twice as far.', apply: () => {} },
      { id: 'secondchance', name: 'Second Chance', desc: 'Second Wind works twice per run.', apply: () => {} },
    ],
  },
  {
    // b57: the defensive tempo card. b59.31 max 10: recharge 8s − 0.6s/level.
    id: 'ward', name: 'Ward', icon: '⬡', max: 10, tint: '#ffe9b6', hue: 50,
    desc: 'A shield absorbs the next hit. Recharges in 8s (−0.6s per level).',
    up: 'Recharges faster.',
    apply: (g) => { g.player.stats.ward += 1; },
    apex: [
      { id: 'bastion', name: 'Bastion', desc: 'Your shield takes two hits before it pops.', apply: () => {} },
      { id: 'mirror', name: 'Mirror', desc: 'Your shield reflects the blocked hit back.', apply: () => {} },
      { id: 'aegis', name: 'Aegis', desc: 'Your shield recharges in half the time.', apply: () => {} },
    ],
  },
  {
    // b57: the tempo lane. +15% fire rate per level while OVERDRIVE.
    id: 'fever', name: 'Fever', icon: '☄', max: 10, tint: '#b6fbca', hue: 344,
    desc: 'While OVERDRIVE: +15% firing rate.',
    up: 'Another +15% firing rate.',
    apply: (g) => { g.player.stats.overdrivePulse += 1; },
    apex: [
      { id: 'tempstorm', name: 'Temp Storm', desc: 'While OVERDRIVE: +40% to all damage you deal.', apply: () => {} },
      { id: 'sustained', name: 'Sustained', desc: 'While OVERDRIVE: your glow fades half as fast.', apply: () => {} },
      { id: 'fevered', name: 'Fevered', desc: 'While OVERDRIVE: +30% firing rate.', apply: () => {} },
    ],
  },
  {
    // b57: dashing arms the floor. b59.31 max 10: +60 dmg and +25px per level.
    id: 'dashbomb', name: 'Delayed Fuse', icon: '⊙', max: 10, tint: '#ffd9b6', hue: 24,
    desc: 'Your dash leaves a bomb where you were: 120 damage, 90px blast, 3s fuse.',
    up: '+60 damage, +25px blast.',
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
    id: 'arc', name: 'Chain Arc', icon: '↯', max: 10, tint: '#c9e2fb', hue: 205,
    desc: 'Shots arc to the nearest creature on hit (50% damage).',
    up: 'Hops hit harder; a new hop at L4 and L7.',
    apply: (g) => { g.player.stats.arc += 1; },
    apex: [
      { id: 'storm', name: 'Storm', desc: 'Your arc hops one more time.', apply: () => {} },
      { id: 'chainlightning', name: 'Chain Lightning', desc: 'Every arc hop deals +40% damage.', apply: () => {} },
      { id: 'widearc', name: 'Wide Arc', desc: 'Your arc leaps 280px instead of 160px.', apply: () => {} },
    ],
  },
  {
    // b57: every shot comes back. b59.31 max 10: return leg ×1.5 → ×2.3.
    id: 'boomerang', name: 'Boomerang', icon: '↩', max: 10, tint: '#f0d9fb', hue: 285,
    desc: 'Shots curve back and strike new enemies on the way home (return leg ×1.5).',
    up: 'The return leg hits harder.',
    apply: (g) => { g.player.stats.boomerang += 1; },
    apex: [
      { id: 'returnfire', name: 'Return Fire', desc: 'The return leg deals double its damage.', apply: () => {} },
      { id: 'twist', name: 'Twist', desc: 'Shots turn home early (25% of range, not 45%).', apply: () => {} },
      { id: 'hurricane', name: 'Hurricane', desc: 'The return leg flies 50% faster.', apply: () => {} },
    ],
  },
  {
    // b57: the rhythm card. b59.31 max 10: wider, stronger (slow caps at 85%).
    id: 'well', name: 'Gravity Well', icon: '◎', max: 10, tint: '#e2d9fb', hue: 265,
    desc: 'Every kill opens a slowing well at the corpse (2.5s, slows 35%).',
    up: 'Wider, stronger well.',
    apply: (g) => { g.player.stats.well += 1; },
    apex: [
      { id: 'singularity', name: 'Singularity', desc: 'Your wells are 150px wider.', apply: () => {} },
      { id: 'deepwell', name: 'Deep Well', desc: 'Your wells slow creatures by up to 95%.', apply: () => {} },
      { id: 'tidal', name: 'Tidal Force', desc: 'Your wells pull creatures toward the corpse.', apply: () => {} },
    ],
  },
  // --- Skill set (b57): cards that pay in a player DECISION ---------------
  {
    // b59.28: the dash's wake. b59.31 max 10: +2% and +0.1s per level.
    id: 'slipstream', name: 'Slipstream', icon: '≫', max: 10, tint: '#c8f4fb', hue: 190,
    desc: 'After dashing: +30% move speed for 1.2s (+2% and +0.1s per level).',
    up: 'Faster, longer wake.',
    apply: (g) => { g.player.stats.slipstream += 1; },
    apex: [
      { id: 'wakefield', name: 'Wake Field', desc: 'Inside your wake: +15% firing rate.', apply: () => {} },
      { id: 'longwake', name: 'Long Wake', desc: 'Inside your wake: you take 10% less damage.', apply: () => {} },
      { id: 'slipgate', name: 'Slip Gate', desc: 'Your wake lasts 1 second longer.', apply: () => {} },
    ],
  },
  {
    // b57: kiting is a damage source. b59.31 max 10: +75% scaling per level.
    id: 'range', name: 'Long Shot', icon: '↔', max: 10, tint: '#c9fbf2', hue: 165,
    desc: 'Shots hit harder the farther they fly (+100% at 300px).',
    up: '+75% more distance scaling.',
    apply: (g) => { g.player.stats.range += 1; },
    apex: [
      { id: 'sniper', name: 'Sniper', desc: 'Long Shot adds +300% at range.', apply: () => {} },
      { id: 'longfuse', name: 'Long Fuse', desc: 'All your shots live 35% longer.', apply: () => {} },
      { id: 'overwatch', name: 'Overwatch', desc: '+20% firing rate.', apply: () => {} },
    ],
  },
  // --- b59.31 (player): the 10-card expansion -----------------------------
  {
    // Economy: the reach for the motes that level you.
    id: 'motecall', name: 'Mote Call', icon: '✴', max: 10, tint: '#b6f3e2', hue: 185,
    desc: 'Mote pull range +40px.',
    up: 'Pull range +40px.',
    apply: (g) => { g.player.stats.magnet += 40; },
    apex: [
      { id: 'vacuum', name: 'Vacuum', desc: 'Motes feed +25% more XP.', apply: () => {} },
      { id: 'streak', name: 'Streak Magnet', desc: 'Chained pickups within 1s widen your pull range (+15px each).', apply: () => {} },
      { id: 'harvest', name: 'Harvest', desc: 'Motes you pulled feed +1 extra glow.', apply: () => {} },
    ],
  },
  {
    // Sustain: the flat HP clock the sim always had, now a lane.
    id: 'mending', name: 'Slow Mending', icon: '✚', max: 10, tint: '#c9fbd9', hue: 140,
    desc: 'Regenerate +1 HP/s.',
    up: '+1 HP/s.',
    apply: (g) => { g.player.stats.regen += 1; },
    apex: [
      { id: 'overdrive', name: 'Battlefield Mending', desc: 'While OVERDRIVE: you regenerate twice as fast.', apply: () => {} },
      { id: 'feast', name: 'Feast', desc: 'Kills heal you 5 HP instantly.', apply: (g) => { g.player.stats.killHeal += 5; } },
      { id: 'lastditch', name: 'Last Ditch', desc: 'Below 30% HP: you regenerate 3× faster.', apply: () => {} },
    ],
  },
  {
    // Mobility: raw move speed — the dash build's ground game.
    id: 'stride', name: 'Swift Stride', icon: '≫', max: 10, tint: '#baf0fb', hue: 195,
    desc: '+6% move speed.',
    up: '+6% move speed.',
    apply: (g) => { g.player.stats.speed += CFG.player.speed * 0.06; },
    apex: [
      { id: 'weave', name: 'Weave', desc: 'Inside a Slipstream wake, your Stride bonus doubles.', apply: () => {} },
      { id: 'afterburn', name: 'Afterburner', desc: 'After a kill: +50% move speed for 0.5s.', apply: () => {} },
      { id: 'danger', name: 'Danger Speed', desc: 'While a creature is within 60px, your Stride bonus doubles.', apply: () => {} },
    ],
  },
  {
    // Shot tempo: the speed of your own projectiles.
    id: 'hyper', name: 'Hyper Rounds', icon: '➤', max: 10, tint: '#d9fbef', hue: 170,
    desc: '+12% shot speed.',
    up: '+12% shot speed.',
    apply: (g) => { g.player.stats.projSpeed *= 1.12; },
    apex: [
      { id: 'mach', name: 'Mach', desc: 'Shots pass through +1 creature.', apply: (g) => { g.player.stats.pierce += 1; } },
      { id: 'longshot', name: 'Longshot Feed', desc: 'Your Long Shot distance scaling is doubled.', apply: () => {} },
      { id: 'sprint', name: 'Sprint Shot', desc: 'For 1s after a dash: shots leave at double speed.', apply: () => {} },
    ],
  },
  {
    // Crit power: what a crit DOES once the crit lands.
    id: 'executioner', name: 'Executioner', icon: '✵', max: 10, tint: '#fbb6c8', hue: 340,
    desc: '+50% crit damage.',
    up: '+50% crit damage.',
    apply: (g) => { g.player.stats.critDmg += 0.5; },
    apex: [
      { id: 'overclock', name: 'Overclock', desc: 'While OVERDRIVE: +15% crit chance.', apply: () => {} },
      { id: 'reaper', name: 'Reaper', desc: 'Crits apply your Finisher bonus again.', apply: () => {} },
      { id: 'stun', name: 'Stun', desc: 'Crits stun the target for 0.3s.', apply: () => {} },
    ],
  },
  {
    // Reduction: the damage-taken lane the pool never had.
    id: 'plating', name: 'Ablative Plating', icon: '▣', max: 10, tint: '#e8e2fb', hue: 255,
    desc: 'Take 6% less damage from all sources (80% cap).',
    up: '−6% damage taken.',
    apply: (g) => { g.player.stats.armor += 0.06; },
    apex: [
      { id: 'shard', name: 'Shard', desc: 'Your plating reflects 20% of the blocked damage back.', apply: () => {} },
      { id: 'secondskin', name: 'Second Skin', desc: 'While your Ward is up: your plating doubles.', apply: () => {} },
      { id: 'molten', name: 'Molten Core', desc: 'Below 25% HP: +15% plating, and attackers burn.', apply: () => {} },
    ],
  },
  {
    // Meta-economy: the rate of the whole run.
    id: 'hoard', name: 'Knowledge Hoard', icon: '❖', max: 10, tint: '#f6ffd6', hue: 60,
    desc: '+8% XP from all sources.',
    up: '+8% XP.',
    apply: (g) => { g.player.stats.xpMult *= 1.08; },
    apex: [
      { id: 'compound', name: 'Compound', desc: 'Each level-up you take grants +2% XP permanently.', apply: () => {} },
      { id: 'overstudy', name: 'Overstudy', desc: 'While OVERDRIVE: +25% XP.', apply: () => {} },
      { id: 'echo', name: 'Echo', desc: 'For 5s after each level-up: XP ×3.', apply: () => {} },
    ],
  },
  {
    // Meter fuel: the kill's glow feed.
    id: 'capacitor', name: 'Glow Capacitor', icon: '◍', max: 10, tint: '#fff0b6', hue: 48,
    desc: 'Kills feed +15% more glow.',
    up: '+15% more glow per kill.',
    apply: (g) => { g.player.stats.glowMult += 0.15; },
    apex: [
      { id: 'supercharge', name: 'Supercharge', desc: 'While OVERDRIVE: glow from kills ×2.', apply: () => {} },
      { id: 'bank', name: 'Bank', desc: 'Your glow meter holds 20 more.', apply: () => {} },
      { id: 'feed', name: 'Feed', desc: 'While OVERDRIVE: your glow mends 1 HP/s.', apply: () => {} },
    ],
  },
  {
    // Control: the shot as a body-mover.
    id: 'repulse', name: 'Repulsor Rounds', icon: '⊕', max: 10, tint: '#d0c9fb', hue: 260,
    desc: 'Landed shots push creatures back (+60 push per level).',
    up: '+60 push.',
    apply: (g) => { g.player.stats.knockback += 60; },
    apex: [
      { id: 'bulldoze', name: 'Bulldoze', desc: 'Your push is ×2 against the big ones (husks).', apply: () => {} },
      { id: 'riot', name: 'Riot', desc: 'For 0.5s after a kill: your push is ×3.', apply: () => {} },
      { id: 'skitter', name: 'Skitter', desc: 'A pushed creature at the arena rim slams the wall for 12 splash damage.', apply: () => {} },
    ],
  },
  {
    // Rhythm: the kill-streak as a damage engine.
    id: 'momentum', name: 'Kill Momentum', icon: '✺', max: 10, tint: '#ffd9c9', hue: 18,
    desc: '+4% damage per live kill-streak stack (max 10; stacks fade 2s after the last kill).',
    up: 'Each stack hits harder.',
    apply: (g) => { g.player.stats.momentum += 1; },
    apex: [
      { id: 'frenzy', name: 'Frenzy', desc: 'At max stacks: +25% firing rate for 3s.', apply: () => {} },
      { id: 'berserk', name: 'Berserk', desc: 'At max stacks: take 20% less damage for 3s.', apply: () => {} },
      { id: 'echo', name: 'Echo Kill', desc: 'As your stacks fall, they detonate in a 120px ring.', apply: () => {} },
    ],
  },
];

// The deep's cards (R37): offered once per run at the 5th Warden kill —
// strategy-reshaping, not stat-scaling. Each is a max-1 rule-inversion
// (beacon floor band 316-344°). They never enter the level-up pool and keep
// their max-1 identity (b59.31 leaves them untouched by design).
export const DEEP_CARDS = [
  {
    id: 'crown', name: 'Nova Crown', icon: '❋', hue: 322, tint: '#b6fbc9',
    desc: 'Your pulse blasts out of you, striking everything near.',
    apply: (g) => { g.player.stats.nova = 1; g.novaT = 0; },
  },
  {
    id: 'remembered', name: 'Remembered', icon: '∞', hue: 336, tint: '#c6fbc4',
    desc: 'You shatter, not die — 3× per run, burning all your glow.',
    apply: (g) => { g.player.stats.remembered = 1; g.player.shattersLeft = CFG.deep.shatters; },
  },
  {
    id: 'hardlight', name: 'Undying Drive', icon: '◈', hue: 318, tint: '#aefbbc',
    desc: 'Your glow never fades: kills feed it +2. Spend it freely.',
    apply: (g) => { g.player.stats.hardlight = 1; },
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
  // Weighted pick: a card you already own (any level below 10) rolls at 1.5x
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
