// mutations.js — the upgrade cards picked on level-up. Pure data + apply.

import { shuffle } from './util.js';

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
    id: 'pierce', name: 'Piercing Glow', icon: '→', max: 5, cost: 10, tint: '#e9fbb6', hue: 142,
    desc: 'Beams pass through +1 creature.',
    apply: (g) => { g.player.stats.pierce += 1; },
  },
  {
    id: 'oversize', name: 'Overbright', icon: '◉', max: 5, cost: 15, tint: '#effbb6', hue: 124,
    desc: 'Beams are 35% bigger and hit harder.',
    apply: (g) => { g.player.stats.projRadius *= 1.35; g.player.stats.damage *= 1.08; },
  },
  {
    id: 'phase', name: 'Swift Phase', icon: '⇶', max: 5, cost: 10, tint: '#b7fbb6', hue: 286,
    desc: 'Dash cooldown −15%.',
    apply: (g) => { g.player.stats.dashCdMax *= 0.85; },
  },
  {
    id: 'bulwark', name: 'Chitin', icon: '⛨', max: 6, tint: '#bdfbb6', hue: 268,
    desc: '+25 max vitality, heal 25.',
    apply: (g) => { g.player.maxHp = Math.round(g.player.maxHp * 1.25 + 10); g.player.hp = Math.min(g.player.maxHp, g.player.hp + 25); },
  },
  {
    id: 'leech', name: 'Sap', icon: '⌬', max: 5, cost: 15, tint: '#d0fbb6', hue: 214,
    desc: 'Heal 8% of the damage you deal.',
    apply: (g) => { g.player.stats.lifesteal += 0.08; },
  },
  {
    id: 'crit', name: 'Critical Flash', icon: '✦', max: 4, cost: 20, tint: '#e2fbb6', hue: 160,
    desc: '+15% chance to crit for double damage.',
    apply: (g) => { g.player.stats.crit = Math.min(1, g.player.stats.crit + 0.15); },
  },
  {
    id: 'seeker', name: 'Seeker Bolt', icon: '➳', max: 3, cost: 30, tint: '#dcfbb6', hue: 178,
    desc: 'Also fire a slow homing bolt with each pulse.',
    apply: (g) => { g.player.stats.seeker += 1; },
  },
  {
    id: 'aoe', name: 'Detonator', icon: '✹', max: 3, cost: 25, tint: '#d6fbb6', hue: 196,
    desc: 'Kills burst, damaging nearby creatures.',
    apply: (g) => { g.player.stats.aoeRadius += 55; g.player.stats.aoeDmg += 14; },
  },
  {
    id: 'thorns', name: 'Thorns', icon: '◬', max: 3, cost: 20, tint: '#bdfbb6', hue: 268,
    desc: 'Reflect 30% of damage from creatures that touch you.',
    apply: (g) => { g.player.stats.thorns += 0.3; },
  },
  // --- Novel-mechanic set (FE-cleared specs, desc strings final) ------------
  {
    id: 'hollow', name: 'Hollow Light', icon: '◌', max: 1, cost: 25, tint: '#b6fbc0', hue: 316,
    desc: 'While dim: mobs can\'t touch you. You can\'t fire; dashes cut.',
    apply: (g) => { g.player.stats.dimVeil = 1; },
  },
  {
    id: 'flaredash', name: 'Flare Dash', icon: '✸', max: 1, cost: 20, tint: '#b6fbca', hue: 344,
    desc: 'With 40+ glow, your dash blazes wide and costs 30.',
    apply: (g) => { g.player.stats.dashFlare = 1; },
  },
  {
    id: 'seeddash', name: 'Seed Dash', icon: '❋', max: 2, tint: '#cafbb6', hue: 232,
    desc: 'Dashes plant a 4s seed that sucks in nearby motes.',
    apply: (g) => { g.player.stats.seedN += 1; },
  },
  {
    id: 'blackfeast', name: 'Black Feast', icon: '◑', max: 1, cost: 25, tint: '#b6fbc5', hue: 330,
    desc: 'Kills cost 3 glow; each missing glow point is +1% damage.',
    apply: (g) => { g.player.stats.blackFeast = 1; },
  },
  {
    id: 'lastlight', name: 'Last Light', icon: '❂', max: 1, cost: 30, tint: '#c3fbb6', hue: 250,
    desc: 'Once: dying at 50+ glow burns it all, re-lighting you.',
    apply: (g) => { g.player.stats.lastLight = 1; },
  },
  {
    id: 'fever', name: 'Re-light Fever', icon: '☄', max: 2, cost: 20, tint: '#b6fbca', hue: 344,
    desc: 'After each re-light: 2s of double damage and fire rate.',
    apply: (g) => { g.player.stats.feverMax += 2; },
  },
];

// Always-available fallback so a run can never dead-end.
const RAD = {
  id: 'radiance', name: 'Radiance', icon: '✺', max: Infinity,
  desc: 'Flare up: heal 50 vitality.',
  apply: (g) => { g.player.hp = Math.min(g.player.maxHp, g.player.hp + 50); },
};

export function rollOptions(game, count = 3) {
  // game.unlocked: Set of card ids available this run (Lumen unlocks).
  // Absent/empty = all unlocked (the headless default, so tests are stable).
  const unlocked = game.unlocked && game.unlocked.size ? game.unlocked : null;
  const available = MUTATIONS.filter((m) => (game.mutCount[m.id] || 0) < m.max && (!unlocked || unlocked.has(m.id)));
  let pool = shuffle(available.slice());
  const picks = [];
  for (const m of pool) {
    if (picks.length >= count) break;
    picks.push(m);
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
