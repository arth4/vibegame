// flavor.js — per-world card names (R41): the same 20 effects, called by the
// world you're in. Player directive: cards keep their exact effect but get a
// themed name + line per world ("in the garden one: Better Spade: +20%
// gardening rate"). Pure content — read by the UI only, the sim never
// touches it. The NEON cave is the base vocabulary (no table: the fallback
// IS neon), so the reference world stays untouched. A missing theme or card
// falls back to the base name/desc from mutations.js.
//
// Descriptions keep the mechanical numbers verbatim — the flavor is in the
// nouns, the math is the math.

export const CARD_FLAVOR = {
  // EMBER — the forge: heat, cinder, slag, the fire that answers fire.
  ember: {
    beam:      { name: 'Molten Core',    desc: 'Your light hits 30% hotter.' },
    rapid:     { name: 'Hot Hand',       desc: 'Pulse 20% faster.' },
    split:     { name: 'Twin Forge',     desc: '+1 molten beam, fanned out.' },
    pierce:    { name: 'Seam Splitter',  desc: 'Beams pass through +1 creature.' },
    oversize:  { name: 'Furnace Heart',  desc: 'Beams are 35% bigger and hit harder.' },
    phase:     { name: 'Ash Step',       desc: 'Dash cooldown −15%.' },
    bulwark:   { name: 'Slag Plating',   desc: '+25 max vitality, heal 25.' },
    leech:     { name: 'Magma Tap',      desc: 'Heal 8% of the damage you deal.' },
    crit:      { name: 'Flare-Up',       desc: '+15% chance to flare for double damage.' },
    seeker:    { name: 'Ember Drifter',  desc: 'Also fire a slow homing cinder.' },
    aoe:       { name: 'Magma Burst',    desc: 'Kills erupt, scorching nearby creatures.' },
    thorns:    { name: 'Cinder Skin',    desc: 'Reflect 30% of damage from creatures that touch you.' },
    hollow:    { name: 'Quench',         desc: 'While dim: you can\'t fire; your dash cuts wider.' },
    flaredash: { name: 'Wildfire Dash',  desc: 'With 40+ glow, your dash blazes wide and costs 30.' },
    slowlight: { name: 'Slow Burn',      desc: 'Every kill holds the world for a beat; chained kills hold less.' },
    firstlight:{ name: 'Daybreak',       desc: 'First kill after re-lighting hits 2× and flares.' },
    blackfeast:{ name: 'Starve the Flame', desc: 'Kills cost 3 glow; each missing glow point is +1% damage.' },
    lastlight: { name: 'Last Ember',     desc: 'Once: dying at 50+ glow burns it all, re-lighting you.' },
    lantern:   { name: 'Forge Lantern',  desc: 'Above 60 glow: your light pushes the swarm back.' },
    fever:     { name: 'Heatwave',       desc: 'After each re-light: 2s of double damage and fire rate.' },
    radiance:  { name: 'Warmth',         desc: 'Flare up: heal 50 vitality.' },
  },

  // FROST — the glacier: cold, shards, the long white quiet.
  frost: {
    beam:      { name: 'Glacier Vein',   desc: 'Your light bites 30% deeper.' },
    rapid:     { name: 'Slipstream',     desc: 'Pulse 20% faster.' },
    split:     { name: 'Shard Split',    desc: '+1 ice beam, fanned out.' },
    pierce:    { name: 'Icicle Lance',   desc: 'Beams pass through +1 creature.' },
    oversize:  { name: 'Avalanche',      desc: 'Beams are 35% bigger and hit harder.' },
    phase:     { name: 'Glacier Glide',  desc: 'Dash cooldown −15%.' },
    bulwark:   { name: 'Frozen Shell',   desc: '+25 max vitality, heal 25.' },
    leech:     { name: 'Frost Siphon',   desc: 'Heal 8% of the damage you deal.' },
    crit:      { name: 'Whiteout',       desc: '+15% chance to white out for double damage.' },
    seeker:    { name: 'Drifting Flake', desc: 'Also fire a slow homing flake.' },
    aoe:       { name: 'Permafrost',     desc: 'Kills freeze-burst, chilling nearby creatures.' },
    thorns:    { name: 'Ice Needles',    desc: 'Reflect 30% of damage from creatures that touch you.' },
    hollow:    { name: 'Deep Freeze',    desc: 'While dim: you can\'t fire; your dash cuts wider.' },
    flaredash: { name: 'Aurora Dash',    desc: 'With 40+ glow, your dash blazes wide and costs 30.' },
    slowlight: { name: 'Still Air',      desc: 'Every kill holds the world for a beat; chained kills hold less.' },
    firstlight:{ name: 'Thaw',           desc: 'First kill after re-lighting hits 2× and flares.' },
    blackfeast:{ name: 'Rationed Heat',  desc: 'Kills cost 3 glow; each missing glow point is +1% damage.' },
    lastlight: { name: 'Last Thaw',      desc: 'Once: dying at 50+ glow burns it all, re-lighting you.' },
    lantern:   { name: 'Lighthouse',     desc: 'Above 60 glow: your light pushes the swarm back.' },
    fever:     { name: 'Polar Snap',     desc: 'After each re-light: 2s of double damage and fire rate.' },
    radiance:  { name: 'Warm Blood',     desc: 'Flare up: heal 50 vitality.' },
  },

  // ABYSS — the deep: pressure, dark water, the things that glow down here.
  abyss: {
    beam:      { name: 'Deep Pressure',  desc: 'Your light deals +30% crushing damage.' },
    rapid:     { name: 'Fast Current',   desc: 'Pulse 20% faster.' },
    split:     { name: 'Twin Stream',    desc: '+1 light beam, fanned out.' },
    pierce:    { name: 'Hadal Lance',    desc: 'Beams pass through +1 creature.' },
    oversize:  { name: 'Leviathan Glow', desc: 'Beams are 35% bigger and hit harder.' },
    phase:     { name: 'Drift',          desc: 'Dash cooldown −15%.' },
    bulwark:   { name: 'Pressure Shell', desc: '+25 max vitality, heal 25.' },
    leech:     { name: 'Angler Siphon',  desc: 'Heal 8% of the damage you deal.' },
    crit:      { name: 'Biolume Flash',  desc: '+15% chance to flash for double damage.' },
    seeker:    { name: 'Wandering Jelly', desc: 'Also fire a slow homing jelly.' },
    aoe:       { name: 'Pressure Bomb',  desc: 'Kills burst, crushing nearby creatures.' },
    thorns:    { name: 'Spine Row',      desc: 'Reflect 30% of damage from creatures that touch you.' },
    hollow:    { name: 'Blackwater',     desc: 'While dim: you can\'t fire; your dash cuts wider.' },
    flaredash: { name: 'Lure Flash',     desc: 'With 40+ glow, your dash blazes wide and costs 30.' },
    slowlight: { name: 'Still Deep',     desc: 'Every kill holds the world for a beat; chained kills hold less.' },
    firstlight:{ name: 'Surface Light',  desc: 'First kill after re-lighting hits 2× and flares.' },
    blackfeast:{ name: 'Hunger Dark',    desc: 'Kills cost 3 glow; each missing glow point is +1% damage.' },
    lastlight: { name: 'Last Lure',      desc: 'Once: dying at 50+ glow burns it all, re-lighting you.' },
    lantern:   { name: 'Angler Lantern', desc: 'Above 60 glow: your light pushes the swarm back.' },
    fever:     { name: 'Riptide',        desc: 'After each re-light: 2s of double damage and fire rate.' },
    radiance:  { name: 'Warm Vent',      desc: 'Flare up: heal 50 vitality.' },
  },

  // INKWELL — the study: paper, ink, the work on the desk.
  inkwell: {
    beam:      { name: 'Bold Stroke',    desc: 'Your light deals +30% damage.' },
    rapid:     { name: 'Quick Hand',     desc: 'Pulse 20% faster.' },
    split:     { name: 'Double Line',    desc: '+1 ink beam, fanned out.' },
    pierce:    { name: 'Through-Line',   desc: 'Beams pass through +1 creature.' },
    oversize:  { name: 'Thick Ink',      desc: 'Beams are 35% bigger and hit harder.' },
    phase:     { name: 'Footnote',       desc: 'Dash cooldown −15%.' },
    bulwark:   { name: 'Bound Cover',    desc: '+25 max vitality, heal 25.' },
    leech:     { name: 'Ink Bleed',      desc: 'Heal 8% of the damage you deal.' },
    crit:      { name: 'Exclamation',    desc: '+15% chance to mark for double damage.' },
    seeker:    { name: 'Wandering Quill', desc: 'Also fire a slow homing quill.' },
    aoe:       { name: 'Ink Splash',     desc: 'Kills blot, staining nearby creatures.' },
    thorns:    { name: 'Errata',         desc: 'Reflect 30% of damage from creatures that touch you.' },
    hollow:    { name: 'Blank Page',     desc: 'While dim: you can\'t fire; your dash cuts wider.' },
    flaredash: { name: 'Blot Dash',      desc: 'With 40+ glow, your dash blazes wide and costs 30.' },
    slowlight: { name: 'Full Stop',      desc: 'Every kill holds the world for a beat; chained kills hold less.' },
    firstlight:{ name: 'First Draft',    desc: 'First kill after re-lighting hits 2× and flares.' },
    blackfeast:{ name: 'Ink Debt',       desc: 'Kills cost 3 glow; each missing glow point is +1% damage.' },
    lastlight: { name: 'Final Draft',    desc: 'Once: dying at 50+ glow burns it all, re-lighting you.' },
    lantern:   { name: 'Desk Lamp',      desc: 'Above 60 glow: your light pushes the swarm back.' },
    fever:     { name: 'Red Ink',        desc: 'After each re-light: 2s of double damage and fire rate.' },
    radiance:  { name: 'Eraser',         desc: 'Flare up: heal 50 vitality.' },
  },

  // CANDY — Candyland: sugar, candy, sweet (R42 — the solid-object batch).
  candy: {
    beam:      { name: 'Caramel Bolt',   desc: 'Your light hits 30% sweeter.' },
    rapid:     { name: 'Sugar Rush',     desc: 'Pulse 20% faster.' },
    split:     { name: 'Twin Lollipop',  desc: '+1 candy beam, fanned out.' },
    pierce:    { name: 'Licorice Whip',  desc: 'Beams pass through +1 creature.' },
    oversize:  { name: 'Gumdrop Heart',  desc: 'Beams are 35% bigger and hit harder.' },
    phase:     { name: 'Cotton Step',    desc: 'Dash cooldown −15%.' },
    bulwark:   { name: 'Candy Shell',    desc: '+25 max vitality, heal 25.' },
    leech:     { name: 'Sugar Pull',     desc: 'Heal 8% of the damage you deal.' },
    crit:      { name: 'Sparkling Flare', desc: '+15% chance to flare for double damage.' },
    seeker:    { name: 'Sticky Candy',   desc: 'Also fire a slow homing candy.' },
    aoe:       { name: 'Candy Burst',    desc: 'Kills erupt, sprinkling nearby creatures.' },
    thorns:    { name: 'Sprinkle Skin',  desc: 'Reflect 30% of damage from creatures that touch you.' },
    hollow:    { name: 'Melt',           desc: 'While dim: you can\'t fire; your dash cuts wider.' },
    flaredash: { name: 'Sugar Dash',     desc: 'With 40+ glow, your dash blazes wide and costs 30.' },
    slowlight: { name: 'Caramel Hold',   desc: 'Every kill sets the world a beat; chained kills set less.' },
    firstlight:{ name: 'First Bite',     desc: 'First kill after re-lighting hits 2× and flares.' },
    blackfeast:{ name: 'Diet Light',     desc: 'Kills cost 3 glow; each missing glow point is +1% damage.' },
    lastlight: { name: 'Last Sweet',     desc: 'Once: dying at 50+ glow burns it all, re-lighting you.' },
    lantern:   { name: 'Candy Lantern',  desc: 'Above 60 glow: your light pushes the swarm back.' },
    fever:     { name: 'Sugar High',     desc: 'After each re-light: 2s of double damage and fire rate.' },
    radiance:  { name: 'Sweet Tooth',    desc: 'Flare up: heal 50 vitality.' },
  },

  // STARLIGHT — the night sky: stars, comets, the long bright dark.
  starlight: {
    beam:      { name: 'Star Vein',      desc: 'Your light bites 30% deeper.' },
    rapid:     { name: 'Stellar Pulse',  desc: 'Pulse 20% faster.' },
    split:     { name: 'Twin Star',      desc: '+1 star beam, fanned out.' },
    pierce:    { name: 'Comet Lance',    desc: 'Beams pass through +1 creature.' },
    oversize:  { name: 'Supernova',      desc: 'Beams are 35% bigger and hit harder.' },
    phase:     { name: 'Gravity Glide',  desc: 'Dash cooldown −15%.' },
    bulwark:   { name: 'Moon Shell',     desc: '+25 max vitality, heal 25.' },
    leech:     { name: 'Starlight Siphon', desc: 'Heal 8% of the damage you deal.' },
    crit:      { name: 'Flare Star',     desc: '+15% chance to flare for double damage.' },
    seeker:    { name: 'Shooting Star',  desc: 'Also fire a slow homing star.' },
    aoe:       { name: 'Constellation',  desc: 'Kills go nova, burning nearby creatures.' },
    thorns:    { name: 'Stardust Edge',  desc: 'Reflect 30% of damage from creatures that touch you.' },
    hollow:    { name: 'Eclipse',        desc: 'While dim: you can\'t fire; your dash cuts wider.' },
    flaredash: { name: 'Comet Dash',     desc: 'With 40+ glow, your dash blazes wide and costs 30.' },
    slowlight: { name: 'Still Night',    desc: 'Every kill holds the world for a beat; chained kills hold less.' },
    firstlight:{ name: 'Morning Star',   desc: 'First kill after re-lighting hits 2× and flares.' },
    blackfeast:{ name: 'Starved Sky',    desc: 'Kills cost 3 glow; each missing glow point is +1% damage.' },
    lastlight: { name: 'Last Star',      desc: 'Once: dying at 50+ glow burns it all, re-lighting you.' },
    lantern:   { name: 'Beacon Star',    desc: 'Above 60 glow: your light pushes the swarm back.' },
    fever:     { name: 'Solar Flare',    desc: 'After each re-light: 2s of double damage and fire rate.' },
    radiance:  { name: 'Moonlight',      desc: 'Flare up: heal 50 vitality.' },
  },

  // CIRCUIT — the board: data, clock, copper (R42 — the solid-object batch).
  circuit: {
    beam:      { name: 'Copper Trace',   desc: 'Your light deals +30% damage.' },
    rapid:     { name: 'Overclock',      desc: 'Pulse 20% faster.' },
    split:     { name: 'Split Bus',      desc: '+1 data beam, fanned out.' },
    pierce:    { name: 'Bus Tunnel',     desc: 'Beams pass through +1 creature.' },
    oversize:  { name: 'Power Core',     desc: 'Beams are 35% bigger and hit harder.' },
    phase:     { name: 'Clock Cycle',    desc: 'Dash cooldown −15%.' },
    bulwark:   { name: 'Solder Plating', desc: '+25 max vitality, heal 25.' },
    leech:     { name: 'Power Siphon',   desc: 'Heal 8% of the damage you deal.' },
    crit:      { name: 'Voltage Spike',  desc: '+15% chance to spike for double damage.' },
    seeker:    { name: 'Data Packet',    desc: 'Also fire a slow homing packet.' },
    aoe:       { name: 'Short Circuit',  desc: 'Kills discharge, shocking nearby creatures.' },
    thorns:    { name: 'Ground Plane',   desc: 'Reflect 30% of damage from creatures that touch you.' },
    hollow:    { name: 'Brownout',       desc: 'While dim: you can\'t fire; your dash cuts wider.' },
    flaredash: { name: 'Burst Mode',     desc: 'With 40+ glow, your dash blazes wide and costs 30.' },
    slowlight: { name: 'Cache Hold',     desc: 'Every kill holds the world for a beat; chained kills hold less.' },
    firstlight:{ name: 'Power On',       desc: 'First kill after re-lighting hits 2× and flares.' },
    blackfeast:{ name: 'Low Power',      desc: 'Kills cost 3 glow; each missing glow point is +1% damage.' },
    lastlight: { name: 'Last Cycle',     desc: 'Once: dying at 50+ glow burns it all, re-lighting you.' },
    lantern:   { name: 'Signal Tower',   desc: 'Above 60 glow: your light pushes the swarm back.' },
    fever:     { name: 'Overdrive',      desc: 'After each re-light: 2s of double damage and fire rate.' },
    radiance:  { name: 'Full Charge',    desc: 'Flare up: heal 50 vitality.' },
  },
};

// The UI's one lookup: themed name+desc for a card in a world, or null to
// fall back to the base card (neon's vocabulary).
export function cardFlavor(theme, id) {
  const set = CARD_FLAVOR[theme];
  return (set && set[id]) || null;
}

// PLACE-NOUN names (R41 FE condition, verbatim): "the Frost" is weather,
// not a place → "the Frost Hollow". The game-over world-path line names the
// route you fell through; the last entry is where you died ("You died in
// the Study"). Content only — the sim tracks theme ids, never these.
export const PLACE_NAMES = {
  neon: 'the Neon Cave',
  ember: 'the Ember Deep',
  frost: 'the Frost Hollow',
  abyss: 'the Hadal',
  inkwell: 'the Study',
  candy: 'the Candyland',
  starlight: 'the Starlight',
  circuit: 'the Circuit',
};

export function placeName(theme) {
  return PLACE_NAMES[theme] || ('the ' + theme);
}
