// mutations.js — the upgrade cards picked on level-up. Pure data + apply.

import { shuffle } from './util.js';
import { CFG } from './config.js';

// Each: { id, name, desc, up, icon, max, apply(game) }
// b59.28 (player: "cards aren't overly verbose, just say what the player
// needs to know… for improvement cards state the improvement, don't need
// to restate the effect"): desc is the ONE-LINE effect for the first pick;
// `up` (repeat picks, LV2+) states only WHAT CHANGES at that level — the
// effect itself is not re-explained.
export const MUTATIONS = [
  {
    id: 'beam', name: 'Focal Beam', icon: '✷', max: 8, tint: '#fafbb6', hue: 92,
    desc: 'Your shots deal +30% damage.',
    up: 'Another +30% damage.',
    apply: (g) => { g.player.stats.damage *= 1.3; },
  },
  {
    id: 'rapid', name: 'Rapid Pulse', icon: '≋', max: 8, tint: '#f4fbb6', hue: 108,
    desc: 'Your shots fire 20% faster.',
    up: 'Another 20% faster.',
    apply: (g) => { g.player.stats.fireRate *= 1.2; },
  },
  {
    id: 'split', name: 'Split Shot', icon: '⋈', max: 5, tint: '#effbb6', hue: 124,
    desc: '+1 shot, fanned out.',
    up: 'One more shot.',
    apply: (g) => { g.player.stats.projCount += 1; },
  },
  {
    id: 'pierce', name: 'Piercing Shot', icon: '→', max: 5, tint: '#e9fbb6', hue: 142,
    desc: 'Shots pass through +1 creature.',
    up: 'One more creature.',
    apply: (g) => { g.player.stats.pierce += 1; },
  },
  {
    id: 'oversize', name: 'Heavy Shot', icon: '◉', max: 5, tint: '#effbb6', hue: 124,
    desc: 'Shots are 35% bigger and hit harder.',
    up: 'Bigger, harder.',
    apply: (g) => { g.player.stats.projRadius *= 1.35; g.player.stats.damage *= 1.08; },
  },
  {
    id: 'phase', name: 'Swift Phase', icon: '⇶', max: 5, tint: '#b7fbb6', hue: 286,
    desc: 'Dash cooldown −15%.',
    up: 'Another −15% cooldown.',
    apply: (g) => { g.player.stats.dashCdMax *= 0.85; },
  },
  {
    id: 'bulwark', name: 'Chitin', icon: '⛨', max: 6, tint: '#bdfbb6', hue: 268,
    desc: '+25 max vitality, heal 25.',
    up: 'More vitality, more heal.',
    apply: (g) => { g.player.maxHp = Math.round(g.player.maxHp * 1.25 + 10); g.player.hp = Math.min(g.player.maxHp, g.player.hp + 25); },
  },
  {
    id: 'leech', name: 'Sap', icon: '⌬', max: 5, tint: '#d0fbb6', hue: 214,
    desc: 'Heal 8% of the damage you deal.',
    up: 'Another +8%.',
    apply: (g) => { g.player.stats.lifesteal += 0.08; },
  },
  {
    id: 'crit', name: 'Critical Flash', icon: '✦', max: 4, tint: '#e2fbb6', hue: 160,
    desc: '+15% chance to crit for double damage.',
    up: 'Another +15% chance.',
    apply: (g) => { g.player.stats.crit = Math.min(1, g.player.stats.crit + 0.15); },
  },
  {
    id: 'seeker', name: 'Seeker Bolt', icon: '➳', max: 3, tint: '#dcfbb6', hue: 178,
    desc: 'Also fire a slow homing bolt with each shot.',
    up: 'One more homing bolt.',
    apply: (g) => { g.player.stats.seeker += 1; },
  },
  {
    id: 'aoe', name: 'Detonator', icon: '✹', max: 3, tint: '#d6fbb6', hue: 196,
    desc: 'Kills burst, damaging nearby creatures.',
    up: 'Wider burst, more damage.',
    apply: (g) => { g.player.stats.aoeRadius += 55; g.player.stats.aoeDmg += 14; },
  },
  {
    id: 'thorns', name: 'Thorns', icon: '◬', max: 3, tint: '#bdfbb6', hue: 268,
    desc: 'Reflect 30% of damage from creatures that touch you.',
    up: 'Reflect more.',
    apply: (g) => { g.player.stats.thorns += 0.3; },
  },
  // --- Novel-mechanic set (FE-cleared specs, desc strings final) ------------
  {
    // b57 (device): Wide Cut is gone — it was the third BRIGHT-focused card
    // in a pool the player wanted the state out of. Its slot takes FINISHER:
    // the killing blow. Wounded creatures take +75%/level — the hunt gets a
    // pay-off beat at the end of every kill, no state required.
    id: 'finisher', name: 'Finisher', icon: '✂', max: 2, tint: '#b6fbc0', hue: 316,
    desc: 'Creatures below half vitality take +75% damage.',
    up: '+75% again.',
    apply: (g) => { g.player.stats.finisher += 1; },
  },
  {
    id: 'flaredash', name: 'Flare Dash', icon: '✸', max: 1, tint: '#b6fbca', hue: 344,
    desc: 'With 40+ drive, your dash blazes wide and costs 20.',
    apply: (g) => { g.player.stats.dashFlare = 1; },
  },
  {
    // R36: replaces Seed Dash (player playtest: "weird, boring, convoluted").
    // Slow Light — the kill is the beat: every mob kill holds the world
    // (hitstop), and chained kills hold less, so a kill spree settles back to
    // base. The Warden's 0.35s kill-stay stays the loudest beat in the game.
    id: 'slowlight', name: 'Slow Time', icon: '✱', max: 2, tint: '#d6fbb6', hue: 196,
    desc: 'Every kill holds the world for a beat; chained kills hold less.',
    up: 'Kills hold a beat longer.',
    apply: (g) => { g.player.stats.slowLight += 1; },
  },
  {
    // b57 (device): Breakthrough is gone — its whole identity was "crossing
    // into the state". Its slot takes SCORCH: shots brand a 2s burn. A
    // damage-over-time lane the pool never had (kills keep crediting: the
    // burn is your damage, motes and all).
    id: 'scorch', name: 'Scorch', icon: '♨', max: 2, tint: '#e2fbb6', hue: 160,
    desc: 'Shots apply a burn: 4 damage per second for 2 seconds.',
    up: 'The burn burns twice as fast.',
    apply: (g) => { g.player.stats.scorch += 1; },
  },
  {
    // Gilded Feast (b57: the other card that keeps riding OVERDRIVE — the
    // sustain/economy lane, now one of two state-based effects, not five):
    // while OVERDRIVE, every kill refunds 3 extra drive — the state that
    // feeds the state.
    id: 'blackfeast', name: 'Gilded Feast', icon: '◑', max: 1, tint: '#b6fbc5', hue: 330,
    desc: 'While OVERDRIVE: kills refund 3 extra drive.',
    apply: (g) => { g.player.stats.blackFeast = 1; },
  },
  {
    id: 'lastlight', name: 'Second Wind', icon: '❂', max: 1, tint: '#c3fbb6', hue: 250,
    desc: 'Once: dying at 50+ drive burns it all and brings you back.',
    apply: (g) => { g.player.stats.lastLight = 1; },
  },
  {
    // b57 (device): Repulsor is gone — "while the state, push the swarm" was
    // state-adjacent control. Its slot takes WARD: a shield that absorbs the
    // next hit, then recharges (8s; level 2: 5s). A defensive tempo card the
    // pool never had — you choose the moment the swarm touches you.
    id: 'ward', name: 'Ward', icon: '⬡', max: 2, tint: '#ffe9b6', hue: 50,
    desc: 'A shield absorbs the next hit. Recharges after 8 seconds.',
    up: 'Recharges in 5 seconds.',
    apply: (g) => { g.player.stats.ward += 1; },
  },
  {
    // Fever (b57: one of the two cards that keep riding OVERDRIVE — the
    // tempo lane): +15% pulse rate per level while the meter holds.
    // Stacks with the base OVERDRIVE +20% damage.
    id: 'fever', name: 'Fever', icon: '☄', max: 2, tint: '#b6fbca', hue: 344,
    // R59.10 (device): the player couldn't tell what "pulse" meant (it meant
    // the shot's firing rate — the code comment said "fire rate" all along).
    // The card text now says the thing plainly.
    desc: 'While OVERDRIVE: your shots fire 15% faster.',
    up: 'Another 15% faster.',
    apply: (g) => { g.player.stats.overdrivePulse += 1; },
  },
  {
    // Delayed Fuse (b57 player idea): dashing arms the floor where you WERE.
    // A 3s fuse, then a blast that hits and scatters everything in the ring.
    // Per level: more damage AND a wider ring. The dashed ring is the
    // telegraph — you can see exactly where your ground is live.
    id: 'dashbomb', name: 'Delayed Fuse', icon: '⊙', max: 3, tint: '#ffd9b6', hue: 24,
    desc: 'Your dash leaves a bomb where you were. It blows after 3 seconds.',
    up: 'Bigger blast, more damage.',
    apply: (g) => { g.player.stats.dashBomb += 1; },
  },
  {
    // Chain Arc (b57): the crowd lane. A landed shot leaps to the nearest
    // other creature for half the shot's own damage — beam and streak ride
    // along. Level 2: the arc hops a second time.
    id: 'arc', name: 'Chain Arc', icon: '↯', max: 2, tint: '#c9e2fb', hue: 205,
    desc: 'Shots arc to the nearest creature on hit (50% damage).',
    up: 'The arc hops a second time.',
    apply: (g) => { g.player.stats.arc += 1; },
  },
  {
    // Boomerang (b57): every shot that leaves you comes back. After 45% of
    // its range it turns home and can strike NEW enemies on the way in
    // (R59.1 device: never the same enemy twice — the return leg used to
    // re-hit the Warden it had just struck and never come home). Level 2:
    // the return leg hits 50% harder.
    id: 'boomerang', name: 'Boomerang', icon: '↩', max: 2, tint: '#f0d9fb', hue: 285,
    desc: 'Shots curve back to you and can strike new enemies on the way home.',
    up: 'The return leg hits 50% harder.',
    apply: (g) => { g.player.stats.boomerang += 1; },
  },
  {
    // Gravity Well (b57): the rhythm card. Every kill opens a well at the
    // corpse that slows the swarm inside for 2.5s — pressure and release,
    // carved out of the fight itself. Level 2: wider and stronger.
    id: 'well', name: 'Gravity Well', icon: '◎', max: 2, tint: '#e2d9fb', hue: 265,
    desc: 'Every kill opens a slowing well at the corpse (2.5s).',
    up: 'Wider and stronger.',
    apply: (g) => { g.player.stats.well += 1; },
  },
  // --- Skill set (b57, player: "more mutations with a skill ceiling — not
  // just making the auto-shots bigger"). Each one turns a player DECISION
  // into power: whether you commit into the rain, and how far you keep the
  // swarm. (b57 late cut: Phantom + Hunt Mark are retired — the player
  // wanted the dash kept to three effects: itself, the fuse, the
  // slipstream.)
  {
    // Slipstream (b59.28, replaces Parry — player device call: "only the
    // Warden does projectiles, it's not as valuable": a boss-only tool
    // sat dead for 90% of a run). The dash's third effect is now a
    // MOVEMENT decision that pays in every fight: dashing leaves a wake —
    // +30% move speed for a while. When to dash becomes when to go
    // faster: re-engage, reposition, break contact. Pairs with Swift
    // Phase (the cooldown) into a coherent dash build.
    id: 'slipstream', name: 'Slipstream', icon: '≫', max: 2, tint: '#c8f4fb', hue: 190,
    desc: 'After dashing: +30% move speed for 1.2 seconds.',
    up: 'The wake lasts 1.8 seconds.',
    apply: (g) => { g.player.stats.slipstream += 1; },
  },
  {
    // Long Shot (b57, skill): kiting is a damage source. The farther a shot
    // has flown when it lands, the harder it hits — the fight stops being
    // "shoot what is next to you".
    id: 'range', name: 'Long Shot', icon: '↔', max: 2, tint: '#c9fbf2', hue: 165,
    desc: 'Shots hit harder the farther they travel (+100% at 300px).',
    up: '+200% at 300px.',
    apply: (g) => { g.player.stats.range += 1; },
  },
];

// The deep's cards (R37): offered once per run at the 5th Warden kill —
// strategy-reshaping, not stat-scaling. Each is a max-1 rule-inversion
// (beacon floor band 316-344°). They never enter the level-up pool.
export const DEEP_CARDS = [
  {
    id: 'crown', name: 'Nova Crown', icon: '❋', hue: 322, tint: '#b6fbc9',
    desc: 'Your pulse blasts out of you, striking everything near.',
    apply: (g) => { g.player.stats.nova = 1; g.novaT = 0; },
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
];

// Always-available fallback so a run can never dead-end.
const RAD = {
  id: 'radiance', name: 'Vigor', icon: '✺', max: Infinity,
  desc: 'Flare up: heal 50 vitality.',
  apply: (g) => { g.player.hp = Math.min(g.player.maxHp, g.player.hp + 50); },
};

export function rollOptions(game, count = 3) {
  // All 20 cards are in the pool from run 1 (R36: the Lumen gate is gone).
  // Weighted pick: a card you already own (any level, not maxed) rolls at
  // 1.5x — the build nudges toward coherence without railroading (FE R36:
  // on the 20-card pool an owned card lands in ~21% of rolls vs 15%
  // uniform; self-limiting as paths max out).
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
