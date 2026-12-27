// mutations.js — the upgrade cards picked on level-up. Pure data + apply.

import { shuffle } from './util.js';
import { CFG } from './config.js';

// Each: { id, name, desc, icon, max, apply(game) }
export const MUTATIONS = [
  {
    id: 'beam', name: 'Focal Beam', icon: '✷', max: 8, tint: '#fafbb6', hue: 92,
    desc: 'Your light deals +30% damage.',
    apply: (g) => { g.player.stats.damage *= 1.3; },
  },
  {
    id: 'rapid', name: 'Rapid Pulse', icon: '≋', max: 8, tint: '#f4fbb6', hue: 108,
    desc: 'Pulse 20% faster.',
    apply: (g) => { g.player.stats.fireRate *= 1.2; },
  },
  {
    id: 'split', name: 'Split Light', icon: '⋈', max: 5, tint: '#effbb6', hue: 124,
    desc: '+1 light beam, fanned out.',
    apply: (g) => { g.player.stats.projCount += 1; },
  },
  {
    id: 'pierce', name: 'Piercing Glow', icon: '→', max: 5, tint: '#e9fbb6', hue: 142,
    desc: 'Beams pass through +1 creature.',
    apply: (g) => { g.player.stats.pierce += 1; },
  },
  {
    id: 'oversize', name: 'Overbright', icon: '◉', max: 5, tint: '#effbb6', hue: 124,
    desc: 'Beams are 35% bigger and hit harder.',
    apply: (g) => { g.player.stats.projRadius *= 1.35; g.player.stats.damage *= 1.08; },
  },
  {
    id: 'phase', name: 'Swift Phase', icon: '⇶', max: 5, tint: '#b7fbb6', hue: 286,
    desc: 'Dash cooldown −15%.',
    apply: (g) => { g.player.stats.dashCdMax *= 0.85; },
  },
  {
    id: 'bulwark', name: 'Chitin', icon: '⛨', max: 6, tint: '#bdfbb6', hue: 268,
    desc: '+25 max vitality, heal 25.',
    apply: (g) => { g.player.maxHp = Math.round(g.player.maxHp * 1.25 + 10); g.player.hp = Math.min(g.player.maxHp, g.player.hp + 25); },
  },
  {
    id: 'leech', name: 'Sap', icon: '⌬', max: 5, tint: '#d0fbb6', hue: 214,
    desc: 'Heal 8% of the damage you deal.',
    apply: (g) => { g.player.stats.lifesteal += 0.08; },
  },
  {
    id: 'crit', name: 'Critical Flash', icon: '✦', max: 4, tint: '#e2fbb6', hue: 160,
    desc: '+15% chance to crit for double damage.',
    apply: (g) => { g.player.stats.crit = Math.min(1, g.player.stats.crit + 0.15); },
  },
  {
    id: 'seeker', name: 'Seeker Bolt', icon: '➳', max: 3, tint: '#dcfbb6', hue: 178,
    desc: 'Also fire a slow homing bolt with each pulse.',
    apply: (g) => { g.player.stats.seeker += 1; },
  },
  {
    id: 'aoe', name: 'Detonator', icon: '✹', max: 3, tint: '#d6fbb6', hue: 196,
    desc: 'Kills burst, damaging nearby creatures.',
    apply: (g) => { g.player.stats.aoeRadius += 55; g.player.stats.aoeDmg += 14; },
  },
  {
    id: 'thorns', name: 'Thorns', icon: '◬', max: 3, tint: '#bdfbb6', hue: 268,
    desc: 'Reflect 30% of damage from creatures that touch you.',
    apply: (g) => { g.player.stats.thorns += 0.3; },
  },
  // --- Novel-mechanic set (FE-cleared specs, desc strings final) ------------
  {
    // R48 rework (the dim is gone with the R48 glow overhaul): the card now
    // rides the BRIGHT bonus — while BRIGHT (60+ glow) the dash IS the
    // weapon: 40% wider reach, 1.5x cut. A combat-mode card, same as before,
    // but a power state instead of a deficit state.
    id: 'hollow', name: 'Blinding Pass', icon: '◌', max: 1, tint: '#b6fbc0', hue: 316,
    desc: 'While BRIGHT: your dash cuts wider and hits harder.',
    apply: (g) => { g.player.stats.brightVeil = 1; },
  },
  {
    id: 'flaredash', name: 'Flare Dash', icon: '✸', max: 1, tint: '#b6fbca', hue: 344,
    desc: 'With 40+ glow, your dash blazes wide and costs 20.',
    apply: (g) => { g.player.stats.dashFlare = 1; },
  },
  {
    // R36: replaces Seed Dash (player playtest: "weird, boring, convoluted").
    // Slow Light — the kill is the beat: every mob kill holds the world
    // (hitstop), and chained kills hold less, so a kill spree settles back to
    // base. The Warden's 0.35s kill-stay stays the loudest beat in the game.
    id: 'slowlight', name: 'Slow Light', icon: '✱', max: 2, tint: '#d6fbb6', hue: 196,
    desc: 'Every kill holds the world for a beat; chained kills hold less.',
    apply: (g) => { g.player.stats.slowLight += 1; },
  },
  {
    // R48 First Light (the re-light is gone): crossing INTO BRIGHT fires the
    // flare burst — flash, ring, knockback, 12 dmg. The threshold is a
    // payoff moment: back above 60 glow, and the room feels it.
    id: 'firstlight', name: 'First Light', icon: '☀', max: 1, tint: '#e2fbb6', hue: 160,
    desc: 'Crossing into BRIGHT (60+ glow) fires a flare that scatters nearby creatures.',
    apply: (g) => { g.player.stats.firstLight = 1; },
  },
  {
    // R48 FE re-cut: the old Black Feast paid you to be DARK (kills cost 3
    // glow, missing glow = +1% damage) — the last "darkness is a resource"
    // card in a bright-is-power economy. Now it is the sustain card: while
    // BRIGHT, every kill refunds 3 extra glow — the state that feeds the state.
    id: 'blackfeast', name: 'Gilded Feast', icon: '◑', max: 1, tint: '#b6fbc5', hue: 330,
    desc: 'While BRIGHT, every kill refunds 3 extra glow — the feast keeps the light burning.',
    apply: (g) => { g.player.stats.blackFeast = 1; },
  },
  {
    id: 'lastlight', name: 'Last Light', icon: '❂', max: 1, tint: '#c3fbb6', hue: 250,
    desc: 'Once: dying at 50+ glow burns it all, re-lighting you.',
    apply: (g) => { g.player.stats.lastLight = 1; },
  },
  {
    // R41: backfills Dark Drink's slot (cut — it paid for BEING dim). The
    // inverse card: rewards BRIGHTNESS. Banked glow becomes a visible ring
    // of pushed-back cave — the light economy made spatial (FE spec).
    id: 'lantern', name: 'Lantern', icon: '◍', max: 3, tint: '#ffe9b6', hue: 50,
    desc: 'Above 60 glow: your light pushes the swarm back.',
    apply: (g) => { g.player.stats.lantern += 1; },
  },
  {
    // R48 Fever rework (the 2s re-light window is gone with the re-light):
    // a while-BRIGHT bonus — +15% pulse rate per level, on for as long as
    // you hold 60+ glow. Stacks with the base BRIGHT +20% damage.
    id: 'fever', name: 'Bright Fever', icon: '☄', max: 2, tint: '#b6fbca', hue: 344,
    desc: 'While BRIGHT: pulse 15% faster per level.',
    apply: (g) => { g.player.stats.brightPulse += 1; },
  },
];

// The deep's cards (R37): offered once per run at the 5th Warden kill —
// strategy-reshaping, not stat-scaling. Each is a max-1 rule-inversion
// (beacon floor band 316-344°). They never enter the level-up pool.
export const DEEP_CARDS = [
  {
    id: 'crown', name: 'Crown of Light', icon: '❋', hue: 322, tint: '#b6fbc9',
    desc: 'Your light pulses out of you, striking everything near.',
    apply: (g) => { g.player.stats.nova = 1; g.novaT = 0; },
  },
  {
    id: 'remembered', name: 'Remembered', icon: '∞', hue: 336, tint: '#c6fbc4',
    desc: 'You shatter, not die — 3× per run, burning all your glow.',
    apply: (g) => { g.player.stats.remembered = 1; g.player.shattersLeft = CFG.deep.shatters; },
  },
  {
    id: 'hardlight', name: 'Hard Light', icon: '◈', hue: 318, tint: '#aefbbc',
    desc: 'The light never fades: kills feed it +2. Spend it freely.',
    apply: (g) => { g.player.stats.hardlight = 1; },
  },
];

// Always-available fallback so a run can never dead-end.
const RAD = {
  id: 'radiance', name: 'Radiance', icon: '✺', max: Infinity,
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
