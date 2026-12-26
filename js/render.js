// render.js — canvas renderer. Browser-only. Reads the Game's state and draws
// it with an additive "light in the dark" look. Visual identity per
// docs/art-direction.md: warm = you, cool = danger, white = pain.

import { TAU, rand } from './util.js';
import { CFG } from './config.js';

// --- color helpers ---------------------------------------------------------
function hexToRgb(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function withAlpha(color, a) {
  if (color[0] === '#') {
    const [r, g, b] = hexToRgb(color);
    return `rgba(${r},${g},${b},${a})`;
  }
  const m = color.match(/hsl\(([^)]+)\)/);
  if (m) return `hsla(${m[1]},${a})`;
  return color;
}
function mixHex(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  const r = Math.round(A[0] + (B[0] - A[0]) * t);
  const gg = Math.round(A[1] + (B[1] - A[1]) * t);
  const bl = Math.round(A[2] + (B[2] - A[2]) * t);
  return `#${((1 << 24) | (r << 16) | (gg << 8) | bl).toString(16).slice(1)}`;
}
// hsl (h: 0-360, s/l: 0..1) -> hex, for the depth-tint mix targets
function hslHex(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
  return `#${((1 << 24) | (f(0) << 16) | (f(8) << 8) | f(4)).toString(16).slice(1)}`;
}

const glowCache = new Map();
function glowSprite(color) {
  let s = glowCache.get(color);
  if (!s) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, withAlpha(color, 0.95));
    grad.addColorStop(0.35, withAlpha(color, 0.5));
    grad.addColorStop(1, withAlpha(color, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    s = c;
    glowCache.set(color, s);
  }
  return s;
}

const BG_MOTES = [];
for (let i = 0; i < 46; i++) {
  BG_MOTES.push({ x: rand(0, 1), y: rand(0, 1), z: rand(0.15, 0.5), r: rand(0.6, 2.0), tw: rand(0, TAU) });
}

// Signature beats (R40; alphas re-derived R41): one ambient motion per
// world — the thing that makes a world a PLACE (FE: "no beat, no ship").
// Screen-space like BG_MOTES: seeded once per theme at load, position a
// pure function of bgTime (no per-frame state, no sim, pauses with the
// game). R41 budget: beat peak ΔL ≥ +9 (motion lowers the JND) — the beats
// must be VISIBLE ambient life on the phone, not a whisper below it. No bob,
// no sparkle, no bright core — never pickup-shaped.
// neon has no beat: the original cave's identity is the fractal drift itself.
const BEATS = {
  // Seed fns take util.rand (two-arg: r(a, b)); zero-arg calls are NaN
  // (QA R40 blocker — the beats were silently dead on every world).
  // Ember — embers RISING off the coal floor: 10-22 px/s up, 0.8-2 s flicker.
  ember: {
    n: 22, color: '#ff9e3d',
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: r(0, 1) * 4 - 2, vy: -(10 + r(0, 1) * 12),
      r: 2.5 + r(0, 1) * 2, a: 0.07 + r(0, 1) * 0.08, fl: 0.5 + r(0, 1) * 0.8, ph: r(0, 1) * TAU }),
  },
  // Frost — glinting crystals FALLING: 28-50 px/s, sharp ^6 glint once per
  // 4-10 s (gl is the half-period: sin(π·t/gl)) + a motion streak
  // (a shard, not a dot).
  frost: {
    n: 20, color: '#bfe4ff',
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: r(0, 1) * 4 - 2, vy: 28 + r(0, 1) * 22,
      a: 0.075 + r(0, 1) * 0.045, gl: 2 + r(0, 1) * 3, ph: r(0, 1) * TAU }),
  },
  // Abyss — plankton SINKING out of the deep (4-11 px/s) + the deep pulse:
  // a 12 s radial brightness breathing at screen center (R41: base 0.14,
  // the breath clears the +9 ΔL floor on the dark base).
  abyss: {
    n: 26, color: '#6fe8d8', pulse: { period: 12, base: 0.14 },
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: r(0, 1) * 5 - 2.5, vy: 4 + r(0, 1) * 7,
      r: 1.0 + r(0, 1) * 0.8, a: 0.07 + r(0, 1) * 0.04, fl: 0.05 + r(0, 1) * 0.08, ph: r(0, 1) * TAU }),
  },
  // Inkwell — ink wisps: 7 long thin tendrils crossing the study at 3-7 px/s,
  // tail trailing the head on a sine, slow per-wisp opacity breath.
  // vy: 0 — horizontal drift only (the shared wrap formula reads b.vy;
  // a missing key made every wisp py NaN, QA R40 blocker 2).
  inkwell: {
    n: 7, color: '#8f8fd8',
    make: (r) => ({ x: r(0, 1), y: 0.12 + r(0, 1) * 0.76, vx: 3 + r(0, 1) * 4, vy: 0,
      len: 60 + r(0, 1) * 70, amp: 6 + r(0, 1) * 8, k: 0.025 + r(0, 1) * 0.025,
      wf: 0.5 + r(0, 1) * 0.5, w: 1.3, a: 0.09 + r(0, 1) * 0.05, bf: 0.08 + r(0, 1) * 0.1, bph: r(0, 1) * TAU }),
  },
  // R42 object beats — a THING moving through the place (solid form, no
  // halo): the candy cave gets lollipops, the sky gets twinkles + a rare
  // comet, the board gets data packets.
  candy: {   // a solid lollipop drifts across the cave, slowly rotating
    n: 3, color: '#9fffd8',
    make: (r) => ({ x: r(0, 1), y: 0.12 + r(0, 1) * 0.76, vx: 9 + r(0, 1) * 8, vy: 0,
      r: 9 + r(0, 1) * 5, spin: 0.35 + r(0, 1) * 0.3, a: 0.8 }),
  },
  starlight: {   // flat stars twinkle in place; a comet crosses on a sin^4 window
    n: 26, color: '#dfe8ff',
    make: (r) => (r(0, 1) < 0.09
      ? { x: r(0, 1), y: r(0, 1), vx: 150, vy: 85, gl: 9 + r(0, 1) * 6, ph: r(0, 1) * TAU,
           len: 70 + r(0, 1) * 30, a: 0.75, comet: 1 }
      : { x: r(0, 1), y: r(0, 1), vx: 0, vy: 0, ro: 1.4 + r(0, 1) * 1.3, rot: r(0, 1) * TAU,
           a: 0.5 + r(0, 1) * 0.4, fl: 0.05 + r(0, 1) * 0.1, ph: r(0, 1) * TAU }),
  },
  circuit: {   // a data packet: solid square head + bright trail, along the board
    n: 8, color: '#6fe8d8',
    make: (r) => ({ x: r(0, 1), y: 0.08 + r(0, 1) * 0.84, vx: (r(0, 1) < 0.5 ? 1 : -1) * (60 + r(0, 1) * 50), vy: 0,
      r: 2.5 + r(0, 1) * 1.5, trail: 22 + r(0, 1) * 14, a: 0.7 + r(0, 1) * 0.25 }),
  },
  // R43 object beats — a THING moving through the place (solid form, no
  // halo): the water gets rising bubbles, the meadow drifting petals, the
  // temple laurel leaves, the picnic floating sugar.
  ocean: {   // bubbles rising off the sand, wobbling
    n: 24, color: '#bfeef5',
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: r(0, 1) * 6 - 3, vy: -(9 + r(0, 1) * 11),
      r: 1.5 + r(0, 1) * 2.6, a: 0.12 + r(0, 1) * 0.10, fl: 0.5 + r(0, 1) * 0.8, ph: r(0, 1) * TAU }),
  },
  garden: {   // petals falling and swaying
    n: 18, color: '#ffd0e8',
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: r(0, 1) * 8 - 4, vy: 10 + r(0, 1) * 10,
      r: 3 + r(0, 1) * 2.5, rot: r(0, 1) * TAU, spin: 0.4 + r(0, 1) * 0.5, a: 0.55 + r(0, 1) * 0.35 }),
  },
  myth: {   // laurel leaves drifting through the temple air
    n: 16, color: '#d8c888',
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: (r(0, 1) < 0.5 ? 1 : -1) * (6 + r(0, 1) * 6), vy: 4 + r(0, 1) * 5,
      r: 4 + r(0, 1) * 3, rot: r(0, 1) * TAU, spin: 0.3 + r(0, 1) * 0.4, a: 0.5 + r(0, 1) * 0.35 }),
  },
  pantry: {   // sugar crystals floating off the table, twinkling
    n: 22, color: '#fff0d0',
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: r(0, 1) * 4 - 2, vy: r(0, 1) * 6 - 3,
      r: 1.6 + r(0, 1) * 1.6, a: 0.5 + r(0, 1) * 0.4, fl: 0.06 + r(0, 1) * 0.10, ph: r(0, 1) * TAU }),
  },
};
const BEAT_SEEDS = {};
function beatSeeds(theme) {
  if (!BEAT_SEEDS[theme]) {
    const spec = BEATS[theme];
    BEAT_SEEDS[theme] = [];
    for (let i = 0; i < spec.n; i++) BEAT_SEEDS[theme].push(spec.make(rand));
  }
  return BEAT_SEEDS[theme];
}

// World themes (R39): the skin registry. A skin is a PALETTE TABLE, not a
// re-implementation — every draw path reads identity from `this.skin` and
// falls back to the original neon palette, so geometry, timing and behavior
// stay byte-identical across worlds; only the identity changes. R40-R42 add
// the other nine worlds (garden, abyss, candy, frost, circuit, myth, pantry,
// starlight, inkwell) with per-world shape work.
// Hazard cues stay universal (the Warden's telegraph/charge/shockwave/blind
// lines keep their red safety language — QA-verified legibility floors);
// only the body art wears the skin.
// The Neon Cave (reference) skin: shape {} = every default = byte-identical
// to the shipped neon rendering. `dim` is R41 — the old hardcoded #43536e
// was BRIGHTER than the new lamp-lit base (the dim worm glowed); the dim
// worm must recede (darker than the local base by ≥10 L*, probe: −15.3).
const NEON_SKIN = {
  dim: { body: '#26324e', core: '#33415e', heart: '#2a3854', head: '#4a5a78' },
  mote: '#a5ec82',
  relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
  shape: {},
};
const SKINS = {
  ember: {
    player: { body: '#ff7a2f', core: '#ffd166', heart: '#fff3d6', head: '#fff8e7' },
    // R41 FE: crimson (hue ~352) — the old amber enemies (hue ~20) sat ON
    // the field's own orange and "what is hunting me" went soft. A ~130°
    // hue break off the field keeps the red hazard language while the
    // Warden (hue 0, size, telegraph) stays the loudest thing in the cave.
    enemy: { mote: '#ff5a6a', dart: '#ff4457', husk: '#e03a52', spitter: '#ff7080' },
    // R40 Art fix: the R39 ring (hue 20°, L255 9.9) measured ΔL −1.3 vs the
    // Warden's own red glow — a band with no edge. Mineral-vein teal keeps
    // the dark-ring tell (ΔL −50 below the body) with a 158° hue break.
    warden: { spore: '#ff8a4a', ring: '#2f5a4a', void: '#12241d' },
    proj: '#ffcf6e',
    // R41: brightened warm-gold — the pickup rides the warm "want" channel
    // in every world (cool pickups in cool worlds blended into the swarm).
    // R41 FE: pushed toward WHITE — the warm gold still blended into the
    // orange field; "cooler white" keeps the want channel, breaks the hue.
    mote: '#fff4d6',
    dim: { body: '#1c0f05', core: '#2a1808', heart: '#201206', head: '#402814' },
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    // R41 shape language: ANGLULAR AND WARM — spiked everything, long tails.
    shape: {
      mote: { spikes: 4, spikeLen: 0.5, pulse: 0.2, tailN: 3, tailGap: 6, tailWig: 3 },
      dart: { dartLen: 1.35, dartWid: 0.85 },
      husk: { sides: 5, spikeLen: 0.45, spin: 0.16, cracked: true, facets: 0 },
      spitter: { sides: 5, spikeLen: 0.5, mouthGlow: 1.3 },
      warden: { spikes: 10, spikeLenMul: 1.35, spikeWidMul: 0.8 },
      player: { tailStretch: 1.35 },
      proj: { stretchMul: 1.25 },
      pickup: { haloMul: 1.1 },
    },
  },
  // In every world the only warm light is the player (+ universal red
  // Warden) — "warm = you" survives the campaign.
  frost: {
    player: { body: '#ffc94d', core: '#fff0b3', heart: '#fff7e0', head: '#fffdf4' },
    enemy: { mote: '#6fd2ff', dart: '#8fffe8', husk: '#96a4ff', spitter: '#c07fff' },
    warden: { spore: '#9fd8ff', ring: '#31587e', void: '#101f30' },
    proj: '#ffdf8f',
    // R41: warm gold — the only warm thing in an all-cool swarm (the R40
    // cool-blue pickup read as a fourth enemy).
    mote: '#ffe6a3',
    dim: { body: '#101826', core: '#1a2436', heart: '#16202e', head: '#2c3a52' },
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    // R41 shape language: CRYSTALLINE — diamond segments, faceted husks,
    // a 12-spike Warden.
    shape: {
      mote: { spikes: 5, spikeLen: 0.4, pulse: 0.15, tailN: 2 },
      dart: { dartLen: 1.5, dartWid: 0.7, tipDot: 1 },
      husk: { sides: 7, spin: 0.12, cracked: false, facets: 1 },
      spitter: { sides: 6, spikeLen: 0.5, mouthGlow: 0.9 },
      warden: { spikes: 12, spikeLenMul: 1.2, spikeWidMul: 0.6 },
      player: { segShape: 'diamond', tailStretch: 1.1 },
      proj: { stretchMul: 1.3 },
      pickup: { haloMul: 1.2 },
    },
  },
  abyss: {
    player: { body: '#ffd36a', core: '#fff3c4', heart: '#fff6d8', head: '#ffffff' },
    enemy: { mote: '#4fd2ff', dart: '#66ffd8', husk: '#7f9dff', spitter: '#a87fe8' },
    warden: { spore: '#7fe8d0', ring: '#5a4a7e', void: '#2a2140' },
    proj: '#ffd98a',
    // R41: the LANTERN — warm gold in the deep (the R40 teal dot was another
    // cool thing in a cool dark).
    mote: '#ffd36a',
    dim: { body: '#03100f', core: '#081c1a', heart: '#051615', head: '#12302c' },
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    // R41 shape language: SMOOTH AND DRIFTING — the deep has no hard edges
    // (spikes 0 everywhere that can go 0), tendrils, a lure, a 6-spike
    // Warden stretched long.
    shape: {
      mote: { spikes: 0, pulse: 0.25, pulseSpeed: 2.5, tendril: 1 },
      dart: { dartLen: 1.2, dartWid: 1.15, tipDot: 1 },
      husk: { sides: 8, spin: 0.08, cracked: false, tendrils: 4 },
      spitter: { sides: 0, mouthGlow: 1.6, lure: 1 },
      warden: { spikes: 6, spikeLenMul: 1.8, spikeWidMul: 0.5 },
      player: { tailStretch: 1.4 },
      proj: { stretchMul: 1.1 },
      pickup: { haloMul: 1.3 },
    },
  },
  inkwell: {
    player: { body: '#ffd166', core: '#fff1c0', heart: '#fff7e2', head: '#fffdf4' },
    enemy: { mote: '#9678e6', dart: '#6d8dff', husk: '#be5ae6', spitter: '#d86fce' },
    warden: { spore: '#b48fff', ring: '#5c4488', void: '#241a38' },
    proj: '#f5d97a',
    // R41: deepened so the (near-white) relight mote separates on paper.
    mote: '#d9c690',
    dim: { body: '#140d05', core: '#1e150a', heart: '#181007', head: '#2e2212' },
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    // R41 shape language: BLOTCHY AND BROKEN — soft ink-blot motes, broken
    // rings, a Warden with wide flat thorns.
    shape: {
      mote: { spikes: 0, pulse: 0.08, blob: 1 },
      dart: { dartLen: 0.9, dartWid: 1.5, tailDot: 1 },
      husk: { sides: 5, spikeLen: 0.15, spin: 0.10, cracked: false, ringGap: 0.5 },
      spitter: { sides: 4, spikeLen: 0.6 },
      warden: { spikes: 8, spikeLenMul: 1.0, spikeWidMul: 1.9 },
      player: { tailWide: 1.4 },
      proj: { stretchMul: 1.0, wideMul: 1.3 },
      pickup: { haloMul: 1.15 },
    },
  },
  // R42 — the SOLID-OBJECT batch (player directive: not everything is a
  // glowy blob). material:'object' routes the swarm mobs to
  // drawObjectSwarm (fill + edge + flat shade, no halo), swaps the Warden's
  // body art (drawObjectWarden — the arch rings + hazard code stay
  // universal), and takes the solid pickup branch in the motes loop.
  // Design call: the PLAYER KEEPS ITS GLOW — "you are the only light in a
  // solid world" is what makes the solid places read as dark and physical.
  // Identity triad: candy = THE GUMMY (the CANDY swarm, THE PEPPERMINT);
  // starlight = THE COMET (the STAR swarm, THE PULSAR); circuit = THE
  // PACKET (the CHIP swarm, THE CORRUPT CORE).
  candy: {
    material: 'object',
    player: { body: '#ffc84d', core: '#fff0c0', heart: '#fff7e0', head: '#fffdf4' },
    dim: { body: '#2a0a20', core: '#3a1430', heart: '#321028', head: '#4a1e3e' },
    // cool mint/aqua/lilac swarm — the cool side of a pink world; the warm
    // things are the player (gold) + the pickup (gold-white) + red.
    enemy: { mote: '#7dffc4', dart: '#8adfff', husk: '#c08aff', spitter: '#a5d8ff' },
    // the Warden's ring is dark BERRY (a wrapper foil) — the ΔL −50
    // dark-ring tell against the red body, a 150° hue break.
    warden: { spore: '#ff9a9a', ring: '#471526', void: '#1f0d16' },
    proj: '#ffe9a8',
    // warm-gold-white pickup (solid wrapped-candy object): the only warm
    // "want" light in the candy cave.
    mote: '#fff3c4',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'gummy' },      dart: { object: 'candyArrow' },
      husk: { object: 'lollipop' },   spitter: { object: 'wrap' },
      warden: { object: 'candyStriped' },
      player: { segShape: 'gummy', tailStretch: 1.1, tailWide: 1.1 },
      proj: { stretchMul: 1.15, wideMul: 1.1 },
      pickup: { object: 'wrapCandy' },
      portal: { object: 'candyGate' },
    },
  },
  starlight: {
    material: 'object',
    player: { body: '#ffc94d', core: '#fff0b3', heart: '#fff7e0', head: '#fffdf4' },
    dim: { body: '#0e1028', core: '#181c3e', heart: '#141836', head: '#262c52' },
    enemy: { mote: '#cfe4ff', dart: '#a8c8ff', husk: '#8fa8e8', spitter: '#b8ccff' },
    warden: { spore: '#9fb8ff', ring: '#252a52', void: '#101226' },
    proj: '#ffdf8f',
    mote: '#ffe6a3',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'star5' },      dart: { object: 'starDart' },
      husk: { object: 'moon' },       spitter: { object: 'cometSpit' },
      warden: { object: 'pulsar' },
      player: { segShape: 'star', tailStretch: 1.5 }, // the longest tail of the campaign
      proj: { stretchMul: 1.35, wideMul: 0.9 },
      pickup: { object: 'starPick' },
      portal: { object: 'starGate' },
    },
  },
  circuit: {
    material: 'object',
    player: { body: '#ffd36a', core: '#fff3c4', heart: '#fff6d8', head: '#ffffff' },
    dim: { body: '#0a1f18', core: '#123026', heart: '#0e2a20', head: '#1c4436' },
    enemy: { mote: '#7ad8ff', dart: '#8fa8ff', husk: '#b48aff', spitter: '#9fd8ff' },
    warden: { spore: '#ff8a8a', ring: '#2a3a4a', void: '#101a22' },
    proj: '#ffe9a8',
    mote: '#ffe9a8',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'chipS' },      dart: { object: 'via' },
      husk: { object: 'chip' },       spitter: { object: 'cap' },
      warden: { object: 'cpu' },
      player: { segShape: 'square', tailWide: 1.15 },
      proj: { stretchMul: 1.4, wideMul: 0.8 },
      pickup: { object: 'padPick' },
      portal: { object: 'socketGate' },
    },
  },
  // R43 — the second SOLID-OBJECT batch. Identity triads: ocean = THE FISH
  // (the SARDINE school, THE GREAT WHITE); garden = THE LADYBUG (the APHID
  // crawl, THE HORNET); myth = THE HERO (the SHADOW harpies, THE GORGON);
  // pantry = THE ANT (the CRUMB swarm, THE SPOON). Same object doctrine as
  // R42: flat fill + hard edge, the player keeps its warm gold, the Warden
  // wears a constant dark ring, hazards stay universal red.
  ocean: {
    material: 'object',
    player: { body: '#ffc84d', core: '#fff0c0', heart: '#fff7e0', head: '#fffdf4' },
    dim: { body: '#04161c', core: '#0a2430', heart: '#081e28', head: '#123a48' },
    // silver/teal school against the deep blue — the cool side of a cool world;
    // warm is the player (gold fish) + pickup (pearl) + red.
    enemy: { mote: '#9fd8e8', dart: '#b8ecf5', husk: '#6fb8d8', spitter: '#7fd8c8' },
    warden: { spore: '#8fd8e8', ring: '#08242e', void: '#041014' },
    proj: '#ffe9a8',
    mote: '#fff3c4',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'sardine' },    dart: { object: 'sardineDart' },
      husk: { object: 'jelly' },      spitter: { object: 'puffer' },
      warden: { object: 'shark' },
      player: { segShape: 'fish', tailStretch: 1.3 },
      proj: { stretchMul: 1.2, wideMul: 1.0 },
      pickup: { object: 'pearl' },
      portal: { object: 'currentGate' },
    },
  },
  garden: {
    material: 'object',
    // THE LADYBUG — warm gold-orange body, dark spots (read as a ladybug at a
    // glance; "warm = you" holds).
    player: { body: '#ffb84d', core: '#fff0c0', heart: '#fff7e0', head: '#fffdf4' },
    dim: { body: '#0a1c08', core: '#142c10', heart: '#10260c', head: '#1e4016' },
    // cool violet/blue bugs break the green field (the swarm never sits on the
    // meadow's own hue).
    enemy: { mote: '#c8a0ff', dart: '#a888ff', husk: '#8870e0', spitter: '#d0b0ff' },
    warden: { spore: '#ffd848', ring: '#2a2008', void: '#141004' },
    proj: '#fff0a0',
    mote: '#ffe6a3',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'aphid' },      dart: { object: 'mite' },
      husk: { object: 'worm' },       spitter: { object: 'beetle' },
      warden: { object: 'hornet' },
      player: { segShape: 'ladybug', tailStretch: 1.0 },
      proj: { stretchMul: 1.1, wideMul: 1.1 },
      pickup: { object: 'berry' },
      portal: { object: 'flowerGate' },
    },
  },
  myth: {
    material: 'object',
    player: { body: '#ffd848', core: '#fff8e0', heart: '#fffdf0', head: '#ffffff' },
    dim: { body: '#14100c', core: '#201a14', heart: '#1a140e', head: '#2c241a' },
    // shadow harpies — cool stone-gray/blue, sculpted silhouettes.
    enemy: { mote: '#8890b0', dart: '#a0a8d0', husk: '#707a9a', spitter: '#b0b8d8' },
    warden: { spore: '#9fe8a8', ring: '#1a2a1a', void: '#0a140a' },
    proj: '#ffe98a',
    mote: '#ffe6a3',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'shadow' },     dart: { object: 'harpy' },
      husk: { object: 'golem' },      spitter: { object: 'trident' },
      warden: { object: 'gorgon' },
      player: { segShape: 'hero', tailStretch: 1.1 },
      proj: { stretchMul: 1.2, wideMul: 1.0 },
      pickup: { object: 'coin' },
      portal: { object: 'columnGate' },
    },
  },
  pantry: {
    material: 'object',
    // THE ANT — warm amber, 3 body segments (head+thorax+abdomen = the worm's
    // 3 segments, a perfect fit).
    player: { body: '#d89048', core: '#ffe8c0', heart: '#fff2e0', head: '#fffdf4' },
    dim: { body: '#140c04', core: '#20160c', heart: '#1a1208', head: '#2c2012' },
    // cool sugar/crumb tones break the warm wood table.
    enemy: { mote: '#a8e0f0', dart: '#c0ecf5', husk: '#80c8e0', spitter: '#b8d8f0' },
    warden: { spore: '#d8e0e8', ring: '#2a3038', void: '#14181c' },
    proj: '#ffe9a8',
    mote: '#fff0c0',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'crumb' },      dart: { object: 'sugar' },
      husk: { object: 'cookie' },     spitter: { object: 'pepper' },
      warden: { object: 'spoon' },
      player: { segShape: 'ant', tailStretch: 1.0 },
      proj: { stretchMul: 1.1, wideMul: 1.1 },
      pickup: { object: 'sugarCube' },
      portal: { object: 'plateGate' },
    },
  },
};

// Ground-structure bakes (R41; math copied verbatim from the probe-verified
// reference, art-r41/probe/tiles.mjs). One-time, precomputed, tiled in
// drawBackground with slow camera parallax (per frame: drawImage only).
// Every tile is SEAMLESS BY CONSTRUCTION: fractal tiles are 128px quadrants
// ping-pong-mirrored to 256 (tile edge value = f(0) on both sides, so the
// wrap step across a seam is exactly 0 — R27's edge-safety rule); the
// noise/Voronoi/blob bakes are torus-periodic functions of (u,v).
// The world tables (CFG.themes.worlds[].ground / neonEnv.ground) are the
// single source for each tile's color + scale + parallax.
function makeTiles() {
  // Smooth escape iter: i + 1 - log2(log|z|/log2); -1 = interior.
  const smooth = (zr, zi, cr, ci, maxIt) => {
    let i = 0;
    for (; i < maxIt; i++) {
      const t = zr * zr - zi * zi + cr;
      zi = 2 * zr * zi + ci;
      zr = t;
      if (zr * zr + zi * zi > 16) break;
    }
    if (i >= maxIt) return -1;
    const r2 = zr * zr + zi * zi;
    if (!Number.isFinite(r2) || r2 <= 0) return -1; // overflow guard: report interior, never NaN (QA R38)
    return i + 1 - Math.log2(Math.log(r2) / 2 / Math.LN2);
  };
  // Alpha profile: faint set body (v<0) + thin glowing coast — a Gaussian
  // peak of the smooth iter at vstar (band half-width sigma).
  const alphaOf = (v, fill, amp, vstar, sigma) => {
    if (v < 0) return fill;
    const d = v - vstar;
    return Math.min(1, amp * Math.exp(-(d * d) / (2 * sigma * sigma)));
  };
  // Canvas tile from a per-pixel alpha fn (rgb baked in).
  const canvasTile = (S, rgb, fn) => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(S, S);
    const d = img.data;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const o = (y * S + x) * 4;
      d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2];
      d[o + 3] = Math.round(Math.max(0, Math.min(1, fn(x, y))) * 255);
    }
    ctx.putImageData(img, 0, 0);
    return cv;
  };
  // Canvas tile from a per-pixel FULL-COLOUR fn (r,g,b,a each 0..1) — the
  // R42 object bakes own their colour per pixel (a gumdrop is pink on top
  // and shaded-berry below; a trace is copper with a dark solder edge).
  // Composites through the same ground loop as the alpha tiles (drawImage
  // + globalAlpha + the layer's composite mode).
  const objTile = (S, fn) => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(S, S);
    const d = img.data;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const [r, g, b, a] = fn(x / S, y / S, x, y);
      const o = (y * S + x) * 4;
      d[o] = Math.round(Math.max(0, Math.min(1, r)) * 255);
      d[o + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255);
      d[o + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255);
      d[o + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    }
    ctx.putImageData(img, 0, 0);
    return cv;
  };
  // deterministic rng (the R42 bakes are seeded so the measured plates are
  // reproducible — art-b42 probe lib)
  const mulberry32 = (seed) => {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  // Fractal quadrant → ping-pong-mirrored 256px tile.
  const fractalTile = (view, rgb, fill, amp, vstar, sigma) => {
    const S = 256, Q = 128;
    const q = new Float32Array(Q * Q);
    const step = view.scale / (Q - 1);
    for (let py = 0; py < Q; py++) {
      const im = view.cy + (py - (Q - 1) / 2) * step;
      for (let px = 0; px < Q; px++) {
        const re = view.cx + (px - (Q - 1) / 2) * step;
        q[py * Q + px] = view.julia
          ? smooth(re, im, view.cx2, view.cy2, view.it) // Julia: z0=point, c fixed
          : smooth(0, 0, re, im, view.it);              // Mandelbrot: z0=0, c=point
      }
    }
    return canvasTile(S, rgb, (x, y) => alphaOf(q[Math.min(y, S - 1 - y) * Q + Math.min(x, S - 1 - x)], fill, amp, vstar, sigma));
  };
  // Torus-wrapped value noise (seamless in the tile).
  const hash2 = (x, y, seed) => {
    let h = (x * 374761393 + y * 668265263 + seed * 974634211) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const sm = (t) => t * t * (3 - 2 * t);
  const pnoise = (x, y, period, seed) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = sm(x - xi), yf = sm(y - yi);
    const g = (ix, iy) => hash2(((ix % period) + period) % period, ((iy % period) + period) % period, seed);
    const a = g(xi, yi), b = g(xi + 1, yi), c = g(xi, yi + 1), dd = g(xi + 1, yi + 1);
    return a + (b - a) * xf + (c - a) * yf + (a - b - c + dd) * xf * yf;
  };
  const torusBlob = (S, blobs, rgb) => canvasTile(S, rgb, (x, y) => {
    const u = x / S, v = y / S;
    let t = 0;
    for (const b of blobs) {
      let du = Math.abs(u - b.x); if (du > 0.5) du = 1 - du;
      let dv = Math.abs(v - b.y); if (dv > 0.5) dv = 1 - dv;
      const d = Math.hypot(du, dv) / b.r;
      t = Math.max(t, b.a * Math.exp(-d * d / 2));
    }
    return t;
  });
  return {
    // NEON (R38 bakes, unchanged — the reference cave's identity): Julia
    // filament web (whisper) + Mandelbrot seahorse valley (the visible read,
    // now at α 0.22 / 760px — the "invisible background" fix).
    fracA: fractalTile({ cx: 0, cy: 0, scale: 2.0, cx2: -0.8, cy2: 0.156, it: 100, julia: true },
      [143, 180, 255], 0.05, 0.30, 45, 5),
    fracB: fractalTile({ cx: -0.745, cy: 0.16, scale: 0.20, it: 160 },
      [150, 168, 240], 0.06, 0.55, 55, 6),
    // EMBER: soft 2-octave magma braise (0.35+0.5n — the 0.25+0.75n variant
    // plate-rejected as a cloud pattern) under a web of FINE hairline cracks
    // (high escape band vstar 45: low bands read as chunky "crown" wallpaper
    // at phone scale — probed refusal).
    emberField: canvasTile(256, [150, 66, 26], (x, y) => {
      const u = x / 256, v = y / 256;
      return 0.35 + 0.5 * (0.6 * pnoise(u * 4, v * 4, 4, 11) + 0.4 * pnoise(u * 9, v * 9, 9, 23));
    }),
    emberCrack: fractalTile({ cx: 0, cy: 0, scale: 2.0, cx2: -0.8, cy2: 0.156, it: 120, julia: true },
      [255, 122, 40], 0.0, 1.0, 45, 4.0),
    // FROST: fine dendritic ice ferns (wider coast + faint set fill — frost
    // spreads, it doesn't crack) over a Voronoi ice-plate lattice (3×3 cells
    // — big polygonal plates, the visible read).
    frostFern: fractalTile({ cx: 0, cy: 0, scale: 2.0, cx2: -0.8, cy2: 0.156, it: 100, julia: true },
      [190, 225, 255], 0.05, 0.55, 18, 7),
    // FROST (R41 FE): three LARGE soft geode pockets per tile — non-repeating
    // anchors that break the lattice's strict grid ("wallpaper" read).
    // Huge + soft like the abyss far-lights: shapes the eye lands on, never
    // a repeatable pattern.
    geode: torusBlob(512, [
      { x: 0.22, y: 0.30, r: 0.40, a: 0.5 }, { x: 0.78, y: 0.72, r: 0.50, a: 0.6 },
      { x: 0.60, y: 0.12, r: 0.34, a: 0.4 },
    ], [210, 240, 255]),
    iceLattice: (() => {
      const cells = 3, edgeW = 2.2, seed = 7;
      const centers = [];
      for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++)
        centers.push([(i + 0.18 + 0.64 * hash2(i, j, seed)) / cells, (j + 0.18 + 0.64 * hash2(j, i, seed + 5)) / cells]);
      return canvasTile(256, [205, 232, 255], (x, y) => {
        const u = x / 256, v = y / 256;
        let d1 = 1e9, d2 = 1e9;
        for (const [cu, cv] of centers) {
          let du = Math.abs(u - cu); if (du > 0.5) du = 1 - du;
          let dv = Math.abs(v - cv); if (dv > 0.5) dv = 1 - dv;
          const d = Math.hypot(du, dv);
          if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
        }
        const gap = d2 - d1; // small near cell boundaries
        return Math.exp(-((edgeW - gap) ** 2) / (2 * 0.9 * 0.9)) * (gap < edgeW + 1.2 ? 1 : 0);
      });
    })(),
    // ABYSS: 4 huge soft far-lights per 900px tile (bioluminescence in the
    // distance — deliberately huge+soft, never pickup-shaped) + faint
    // horizontal pressure strata.
    farLights: torusBlob(512, [
      { x: 0.24, y: 0.30, r: 0.30, a: 0.75 }, { x: 0.74, y: 0.62, r: 0.42, a: 0.9 },
      { x: 0.52, y: 0.12, r: 0.22, a: 0.55 }, { x: 0.16, y: 0.82, r: 0.26, a: 0.6 },
    ], [90, 220, 200]),
    strata: canvasTile(256, [70, 160, 150], (x, y) => {
      const u = x / 256, v = y / 256;
      return Math.max(0, 0.35 + 0.65 * Math.sin(v * TAU * 2.2 + pnoise(u * 3, v * 0.8, 3, 17) * 1.6));
    }),
    // INKWELL: per-pixel paper grain under near-opaque deep-indigo ink
    // washes (the one source-over layer — a darkening can only reach the
    // wash's own luminance, so the blotches go deep to read).
    inkGrain: canvasTile(256, [235, 215, 180], (x, y) => 0.3 + 0.7 * hash2(x, y, 41)),
    wash: torusBlob(512, [
      { x: 0.20, y: 0.22, r: 0.20, a: 0.85 }, { x: 0.72, y: 0.16, r: 0.16, a: 0.75 },
      { x: 0.82, y: 0.68, r: 0.24, a: 0.9 }, { x: 0.38, y: 0.74, r: 0.18, a: 0.8 },
      { x: 0.50, y: 0.44, r: 0.30, a: 0.6 },
    ], [40, 36, 92]),
    // ================= R42 — SOLID-OBJECT WORLDS (art-b42 probe, verbatim) =
    // The object bakes bake FILL + EDGE + flat shade into the pixel — a
    // gumdrop you could lick, a star with points, a copper trace with a via
    // pad. Full-colour where the object has several colours (objTile);
    // alpha+rgb where one colour tints a structure (canvasTile).
    // CANDYLAND — gumdrops (the non-repeating anchor): 3 HUGE flat-shaded
    // pastel mounds per 512 tile, crisp rim + hard shaded base + top
    // highlight — a solid mound, not a glow.
    gumdrops: objTile(512, (u, v) => {
      const domes = [
        { x: 0.22, y: 0.30, r: 0.42, a: 0.70, col: [0.98, 0.62, 0.80] },   // strawberry
        { x: 0.76, y: 0.66, r: 0.50, a: 0.68, col: [0.50, 0.90, 0.70] },  // mint
        { x: 0.58, y: 0.10, r: 0.34, a: 0.66, col: [0.74, 0.64, 0.95] },  // lilac
      ];
      const q8 = (t) => Math.max(0, Math.min(1, t));
      const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      let R = 0, G = 0, B = 0, A = 0;
      for (const b of domes) {
        let du = Math.abs(u - b.x); if (du > 0.5) du = 1 - du;
        let dv = Math.abs(v - b.y); if (dv > 0.5) dv = 1 - dv;
        const d = Math.hypot(du, dv) / b.r;
        if (d > 1) continue;
        const edge = q8((1 - d) * 14);
        const al = b.a * edge;
        if (al <= 0.003) continue;
        const base = 0.55 * q8((dv / b.r - 0.45) / 0.35);  // hard shaded bottom band
        const hi = 0.22 * q8(1 - Math.hypot(du / (b.r * 0.75), (dv / b.r + 0.45) * 1.7) / 0.5);
        let c = mix3(b.col, [0.42, 0.07, 0.26], base);
        c = mix3(c, [1, 1, 1], hi);
        R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al);
        A = al + A * (1 - al);
      }
      return [R, G, B, A];
    }),
    // CANDYLAND — fudge floor: 2-octave warm mottle (0.35+0.5n — a mottle,
    // never a cloud pattern), the probe's measured braise.
    candyFudge: canvasTile(256, [168, 74, 118], (x, y) => {
      const u = x / 256, v = y / 256;
      return 0.35 + 0.5 * (0.6 * pnoise(u * 4, v * 4, 4, 31) + 0.4 * pnoise(u * 9, v * 9, 9, 37));
    }),
    // CANDYLAND — sprinkles (THE fingerprint): 34 thin rounded capsules
    // ("jimmies") in FIVE pastels — the colour variety is what reads as
    // candy, not bone (all-cream probed as bone/lichen). Each: flat pastel
    // body + same-hue dark 1px edge + a tiny white shine. Kept inside a
    // margin — seamless by construction.
    sprinkles: (() => {
      const S = 256, rng = mulberry32(13);
      const N = 34, margin = 10;
      const pastels = [
        [1.0, 0.96, 0.85],  // cream
        [0.72, 1.0, 0.87],  // mint
        [0.87, 0.80, 1.0],  // lilac
        [0.76, 0.90, 1.0],  // sky
        [1.0, 0.80, 0.88],  // strawberry
      ];
      const sp = [];
      for (let i = 0; i < N; i++) {
        const body = pastels[(rng() * pastels.length) | 0];
        sp.push({
          x: margin + rng() * (S - 2 * margin), y: margin + rng() * (S - 2 * margin),
          ang: rng() * Math.PI, len: 8 + rng() * 6, w: 2.7 + rng() * 1.1,
          body, edge: [body[0] * 0.55, body[1] * 0.38, body[2] * 0.5],
        });
      }
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        for (const s of sp) {
          const dx0 = x - s.x, dy0 = y - s.y;
          const c = Math.cos(-s.ang), sn = Math.sin(-s.ang);
          const lx = dx0 * c - dy0 * sn, ly = dx0 * sn + dy0 * c;
          const hx = Math.abs(lx) - s.len / 2, hy = Math.abs(ly) - s.w / 2;
          const d = Math.hypot(Math.max(hx, 0), Math.max(hy, 0)) + Math.min(Math.max(hx, hy), 0);
          let col = null, al = 0;
          if (d < s.w - 0.7) { col = s.body; al = 1; }             // flat pastel body
          else if (d < s.w + 0.35) { col = s.edge; al = 0.85; }    // dark edge
          const sdx = lx + s.len * 0.24, sdy = ly;                 // shine dot
          if (Math.hypot(sdx, sdy) < 0.9) { col = [1, 1, 1]; al = 0.9; }
          if (col) { R = Math.max(R, col[0]); G = Math.max(G, col[1]); B = Math.max(B, col[2]); A = Math.max(A, al); }
        }
        return [R, G, B, A];
      });
    })(),
    // STARLIGHT — star field (THE fingerprint): 110 small CRISP flat 5-point
    // stars + 8 bright 4-pointed stars per 256 tile — 0.5px AA edge, NO
    // halo. Points, not glows (R42).
    starField: (() => {
      const S = 256, rng = mulberry32(21);
      const stars = [];
      for (let i = 0; i < 110; i++)
        stars.push({ x: rng() * S, y: rng() * S, ro: 1.0 + rng() * 1.2, n: 5, ri: 0, b: 0.4 + rng() * 0.5, rot: rng() * TAU });
      for (let i = 0; i < 8; i++)
        stars.push({ x: rng() * S, y: rng() * S, ro: 3.2 + rng() * 2.2, n: 4, ri: 0.32, b: 1.0, rot: rng() * TAU });
      for (const s of stars) if (s.ri === 0) s.ri = s.ro * 0.45;
      const col = [0.91, 0.94, 1.0];
      return objTile(S, (u, v, x, y) => {
        let t = 0;
        for (const s of stars) {
          let dx = Math.abs(x - s.x); if (dx > S / 2) dx = S - dx;
          let dy = Math.abs(y - s.y); if (dy > S / 2) dy = S - dy;
          const d = Math.hypot(dx, dy);
          if (d > s.ro + 1) continue;
          // star angular radius at this angle (0 at a spike, 1 at a valley)
          const th = Math.atan2(dy, dx) - s.rot;
          const seg = ((th * s.n / Math.PI + s.n * 2) % 2 + 2) % 2;
          const rr = s.ro + (s.ri - s.ro) * Math.min(1, Math.abs(seg - 1));
          t = Math.max(t, d < rr ? s.b : (d < rr + 0.5 ? s.b * 0.45 : 0)); // flat + 0.5px AA
        }
        return [col[0], col[1], col[2], t];
      });
    })(),
    // STARLIGHT — constellations: 14 nodes + a winding link chain + 3 chords,
    // 1px gaussian lines + node dots — a real line-drawing in the sky.
    // Torus-exact per-segment distance (9 endpoint offsets).
    constellations: (() => {
      const S = 512, rng = mulberry32(29);
      const nodes = [];
      for (let i = 0; i < 14; i++) nodes.push([rng() * S, rng() * S]);
      const links = [];
      let prev = 0;
      for (let i = 1; i < 14; i++) { links.push([prev, i]); prev = i; } // random winding chain
      links.push([3, 9], [5, 11], [0, 12]); // a few chords
      return canvasTile(S, [205, 215, 255], (x, y) => {
        let t = 0;
        for (const [i0, i1] of links) {
          const [x0, y0] = nodes[i0], [x1, y1] = nodes[i1];
          let best = 1e9;
          for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
            const X0 = x0 + ox, Y0 = y0 + oy, X1 = x1 + ox, Y1 = y1 + oy;
            const dx = X1 - X0, dy = Y1 - Y0;
            const L2 = dx * dx + dy * dy || 1;
            let tt = ((x - X0) * dx + (y - Y0) * dy) / L2;
            tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
            const d = Math.hypot(x - (X0 + dx * tt), y - (Y0 + dy * tt));
            if (d < best) best = d;
          }
          t = Math.max(t, Math.exp(-(best * best) / (2 * 0.75 * 0.75)));
        }
        for (const [nx, ny] of nodes) {
          let dx = Math.abs(x - nx); if (dx > S / 2) dx = S - dx;
          let dy = Math.abs(y - ny); if (dy > S / 2) dy = S - dy;
          const d = Math.hypot(dx, dy);
          t = Math.max(t, Math.exp(-(d * d) / (2 * 2.4 * 2.4)));
        }
        return t;
      });
    })(),
    // STARLIGHT — nebula (the anchor): R42 fold — the soft additive pools
    // read as a glow (the player's exact complaint). Now a FLAT milky-way
    // band: two diagonal gaussian streaks, wrap-exact (integer frequency
    // only — sin(TAU·(nu + mv − c)) has period 1 in both axes), drawn
    // source-over by the ground loop. A solid shape in the sky.
    nebula: canvasTile(512, [150, 160, 255], (x, y) => {
      const u = x / 512, v = y / 512;
      const band = (a, b, c, w) => {
        const d = Math.sin(TAU * (a * u + b * v - c));
        return Math.exp(-(d * d) / (2 * w * w));
      };
      return Math.max(0.7 * band(1, 1, 0.32, 0.055), 0.4 * band(2, -1, 0.71, 0.09));
    }),
    // CIRCUIT — traces (THE fingerprint): 13 Manhattan walks (2-4
    // axis-aligned segments) — copper body + dark solder edge + VIA PADS
    // (bright ring, dark hole). Right-angle routing is the fingerprint.
    // Torus-exact axis-aligned segment distance.
    traces: (() => {
      const S = 256, rng = mulberry32(53);
      const segs = [], vias = [];
      const N = 13;
      for (let i = 0; i < N; i++) {
        let x = 10 + rng() * (S - 20), y = 10 + rng() * (S - 20);
        vias.push([x, y]);
        const nSeg = 2 + Math.floor(rng() * 3);
        for (let s = 0; s < nSeg; s++) {
          const horiz = rng() < 0.5;
          const len = (14 + rng() * 30) * (rng() < 0.5 ? 1 : -1);
          const nx = horiz ? x + len : x, ny = horiz ? y : y + len;
          segs.push([x, y, nx, ny]);
          x = nx; y = ny;
        }
        vias.push([x, y]);
      }
      const copper = [0.86, 0.66, 0.34], edge = [0.42, 0.33, 0.16], pad = [0.95, 0.78, 0.42], hole = [0.05, 0.12, 0.09];
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        const over = (c, al) => { if (al <= 0.003) return; R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al); A = al + A * (1 - al); };
        for (const [x0, y0, x1, y1] of segs) {
          const horiz = Math.abs(x0 - x1) >= Math.abs(y0 - y1);
          let best = 1e9;
          for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
            const X0 = x0 + ox, Y0 = y0 + oy, X1 = x1 + ox, Y1 = y1 + oy;
            let d;
            if (horiz) { const lo = Math.min(X0, X1), hi = Math.max(X0, X1); d = Math.hypot(x - Math.max(lo, Math.min(x, hi)), y - Y0); }
            else { const lo = Math.min(Y0, Y1), hi = Math.max(Y0, Y1); d = Math.hypot(x - X0, y - Math.max(lo, Math.min(y, hi))); }
            if (d < best) best = d;
          }
          if (best < 1.15) over(copper, 1);
          else if (best < 2.1) over(edge, 0.8);
        }
        for (const [vx, vy] of vias) {
          let dx = Math.abs(x - vx); if (dx > S / 2) dx = S - dx;
          let dy = Math.abs(y - vy); if (dy > S / 2) dy = S - dy;
          const d = Math.hypot(dx, dy);
          if (d < 1.4) over(hole, 0.9);
          else if (d < 3.2) over(pad, 0.95);
          else if (d < 4.0) over(edge, 0.5);
        }
        return [R, G, B, A];
      });
    })(),
    // CIRCUIT — chip glow (the anchor): 3 huge soft rounded-square "die"
    // light pools per 512 tile — the macro-motherboard's far glow
    // (rounded-rect SDF, torus offsets, gaussian edge).
    chipGlow: canvasTile(512, [120, 210, 180], (x, y) => {
      const u = x / 512, v = y / 512;
      const chips = [
        { x: 0.25, y: 0.30, w: 0.40, h: 0.34, cr: 0.10, a: 0.55 },
        { x: 0.75, y: 0.68, w: 0.48, h: 0.42, cr: 0.12, a: 0.7 },
        { x: 0.62, y: 0.14, w: 0.30, h: 0.26, cr: 0.08, a: 0.45 },
      ];
      let t = 0;
      for (const ch of chips) {
        let best = 1e9;
        for (const ox of [-1, 0, 1]) for (const oy of [-1, 0, 1]) {
          const dx = u - (ch.x + ox), dy = v - (ch.y + oy);
          const qx = Math.abs(dx) - (ch.w / 2 - ch.cr);
          const qy = Math.abs(dy) - (ch.h / 2 - ch.cr);
          const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - ch.cr;
          if (d < best) best = d;
        }
        t = Math.max(t, ch.a * Math.exp(-(Math.max(0, best) ** 2) / (2 * 0.075 * 0.075)));
      }
      return t;
    }),
    // CIRCUIT — chip anchors (R42 fold, FE: "give the circuit 2-3 big
    // anchor components — one big chip package, a resistor strip, a
    // silkscreen label"). Flat fills + dark edges, kept in a 60px margin
    // (seamless by construction, like sprinkles). The macro-motherboard's
    // BIG things — without them the traces read as wallpaper.
    chipAnchors: (() => {
      const S = 512;
      const CX = 0.52 * S, CY = 0.40 * S, CW = 150, CH = 128, CR = 10;
      const RX = 0.27 * S, RY = 0.78 * S, RW = 92, RH = 20, RA = -0.35;
      const dark = [0.10, 0.10, 0.13], pin = [0.72, 0.55, 0.25], die = [0.85, 0.68, 0.30];
      const tan = [0.80, 0.66, 0.42], leads = [0.65, 0.50, 0.25];
      const bands = [[0.12, 0.12, 0.12], [0.70, 0.12, 0.12], [0.80, 0.60, 0.15], [0.42, 0.15, 0.42]];
      const silkC = [0.85, 0.92, 0.85];
      const rrDist = (px, py, cx, cy, w, h, cr) => {
        const qx = Math.abs(px - cx) - (w / 2 - cr), qy = Math.abs(py - cy) - (h / 2 - cr);
        return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - cr;
      };
      const resLocal = (x, y) => {
        const dx = x - RX, dy = y - RY, c = Math.cos(-RA), s = Math.sin(-RA);
        return [dx * c - dy * s, dx * s + dy * c];
      };
      const silk = [{ x: 0.52, y: 0.165, w: 120, h: 3 }, { x: 0.52, y: 0.205, w: 80, h: 3 }];
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        const over = (c, al) => {
          if (al <= 0.003) return;
          R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al);
          A = al + A * (1 - al);
        };
        // chip pins — 10 per long side, 8 per short side (gold, flat)
        for (let i = 0; i < 10; i++) {
          const px = CX - CW / 2 + ((i + 0.5) / 10) * CW;
          if (Math.abs(x - px) < 6 && Math.abs(y - (CY - CH / 2 - 7)) < 7) over(pin, 1);
          if (Math.abs(x - px) < 6 && Math.abs(y - (CY + CH / 2 + 7)) < 7) over(pin, 1);
        }
        for (let i = 0; i < 8; i++) {
          const py = CY - CH / 2 + ((i + 0.5) / 8) * CH;
          if (Math.abs(y - py) < 6 && Math.abs(x - (CX - CW / 2 - 7)) < 7) over(pin, 1);
          if (Math.abs(y - py) < 6 && Math.abs(x - (CX + CW / 2 + 7)) < 7) over(pin, 1);
        }
        // chip body + lit die + notch dot
        const dChip = rrDist(x, y, CX, CY, CW, CH, CR);
        if (dChip < 0) over(dark, 1); else if (dChip < 1.5) over(dark, 0.5);
        const dDie = rrDist(x, y, CX, CY, 74, 62, 6);
        if (dDie < 0) {
          over(die, 0.95);
          if (Math.hypot(x - (CX - 22), y - (CY - 20)) < 5) over([0.05, 0.05, 0.07], 0.9);
        }
        // resistor: copper leads + tan body + four colour bands
        const [lx, ly] = resLocal(x, y);
        if (Math.abs(ly) < 3 && lx > RW / 2 && lx < RW / 2 + 26) over(leads, 1);
        if (Math.abs(ly) < 3 && lx < -RW / 2 && lx > -RW / 2 - 26) over(leads, 1);
        const dRes = rrDist(lx, ly, 0, 0, RW, RH, 4);
        if (dRes < 0) over(tan, 1); else if (dRes < 1) over(tan, 0.5);
        for (let i = 0; i < 4; i++) {
          const bx = -RW / 2 + 18 + i * 18;
          if (Math.abs(lx - bx) < 5 && Math.abs(ly) < RH / 2 + 1) over(bands[i], 0.9);
        }
        // silkscreen label bars (the board's white printing)
        for (const bar of silk) {
          const bx = bar.x * S, by = bar.y * S;
          if (Math.abs(x - bx) < bar.w / 2 && Math.abs(y - by) < bar.h / 2 + 0.5) over(silkC, 0.55);
        }
        return [R, G, B, A];
      });
    })(),
    // ================= R43 — the second SOLID-OBJECT batch (b43) =
    // Same seamless-by-construction rules: torus noise (pnoise) for mottle,
    // integer-frequency bands for wrap-exact patterns, margin-contained
    // objects for the fingerprints.
    // OCEAN — god rays (anchor): 3 diagonal light shafts, integer frequency
    // (period 1 in both axes), soft gaussian.
    godRays: canvasTile(512, [180, 230, 240], (x, y) => {
      const u = x / 512, v = y / 512;
      const shaft = (a, b, c, w) => Math.exp(-(Math.sin(TAU * (a * u + b * v - c)) ** 2) / (2 * w * w));
      return Math.max(0.55 * shaft(2, 1, 0.15, 0.05), 0.4 * shaft(1, 2, 0.5, 0.07), 0.3 * shaft(3, 1, 0.75, 0.045));
    }),
    // OCEAN — sandy floor mottle (source-over).
    seaFloor: canvasTile(256, [210, 190, 150], (x, y) => {
      const u = x / 256, v = y / 256;
      return 0.3 + 0.5 * (0.6 * pnoise(u * 3, v * 3, 3, 71) + 0.4 * pnoise(u * 7, v * 7, 7, 77));
    }),
    // OCEAN — coral heads + kelp (fingerprint). b43 self-review: the v1 head
    // (4 equal lobes at 90°) read as a WALLPAPER GRID OF FLOWER CROSSES and
    // outshouted the sardine swarm. Now: 4 BIG irregular heads (random lobe
    // count/angle, some branching stalks instead of lobes) in MUTED tones
    // (mixed toward the sea base — the coral is set-dressing, not confetti),
    // + 4 slow kelp strands for vertical movement.
    coral: (() => {
      // b43 self-review fold #2: the v1 (4 heads / 512 tile @ s:480) still read
      // as a PERIODIC GRID of 4-lobed clusters — the phone view (720px) is only
      // 1.5× the 480 tile, so the same 4 heads tiled visibly. Fix: a tile LARGER
      // than the phone view width (s:900) with 11 DIVERSE heads (blobs / lobed /
      // stalked, a wide size range) — no horizontal repeat exists on the phone,
      // so the field reads as scattered coral, not a wallpaper.
      const S = 900, rng = mulberry32(91);
      const base = [0.05, 0.26, 0.31]; // the sea bg1 — mixing toward it = "in the water"
      const mixB = (c, f) => [c[0] + (base[0] - c[0]) * f, c[1] + (base[1] - c[1]) * f, c[2] + (base[2] - c[2]) * f];
      const raw = [[0.78, 0.42, 0.44], [0.85, 0.56, 0.38], [0.66, 0.44, 0.6], [0.42, 0.66, 0.55], [0.82, 0.5, 0.5]];
      const cols = raw.map((c) => mixB(c, 0.38)); // muted, in-water
      const heads = [];
      for (let i = 0; i < 11; i++) {
        const kind = rng(); // <0.30 plain blob · <0.70 lobed · else stalked
        const lobes = [];
        if (kind >= 0.30) {
          const n = 4 + ((rng() * 3) | 0); // 4-6
          for (let l = 0; l < n; l++)
            lobes.push({ ang: rng() * TAU, dist: 0.5 + rng() * 0.6, sz: 0.18 + rng() * 0.24 });
        }
        // 100px margin: max lobe extent r·(dist+sz) = 62·(1.1+0.42) ≈ 94px, and
        // the stalk reaches ~r·1.45 ≈ 90px above the head centre — both inside
        // the margin, so no head clips a seam (kd()'s torus distance is the
        // backstop).
        heads.push({ x: 100 + rng() * (S - 200), y: 100 + rng() * (S - 200), r: 22 + rng() * 40,
          col: cols[(rng() * cols.length) | 0], lobes, stalk: kind >= 0.70 || rng() < 0.3 });
      }
      const kelp = [];
      for (let i = 0; i < 7; i++) kelp.push({ x: 60 + rng() * (S - 120), amp: 10 + rng() * 14, ph: rng() * TAU, w: 3 + rng() * 2.5 });
      const kd = (px, q) => { let d = Math.abs(px - q); if (d > S / 2) d = S - d; return d; };
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        const over = (c, al) => { if (al <= 0.003) return; R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al); A = al + A * (1 - al); };
        for (const k of kelp) {
          // a wavy vertical strand (sin of v, period 1 — wrap-exact)
          const kx = k.x + Math.sin(TAU * v + k.ph) * k.amp;
          if (kd(x, kx) < k.w / 2) over([0.18, 0.42, 0.38], 0.8);
        }
        for (const h of heads) {
          const d = Math.hypot(kd(x, h.x), kd(y, h.y));
          const hr = h.r * 0.55;
          if (d < hr) over(h.col, 0.95);
          else if (d < hr + 1.5) over(mixB(h.col, 0.7), 0.8);
          for (const l of h.lobes) {
            const lx = h.x + Math.cos(l.ang) * h.r * l.dist, ly = h.y + Math.sin(l.ang) * h.r * l.dist;
            if (Math.hypot(kd(x, lx), kd(y, ly)) < h.r * l.sz) over(h.col, 0.9);
          }
          if (h.stalk) {
            // a branching stalk: 2 short segments rising from the head. QA b43
            // MINOR: point-sampling every 2px was this 900² bake's hot path — a
            // single point-to-segment distance is the same shape at ~20× less
            // work (the stalks are margin-contained, so no torus wrap is needed).
            const sx = h.x, sy = h.y - hr;
            for (const off of [-0.25, 0.3]) {
              const ex = sx + off * h.r * 0.8, ey = sy - h.r * (0.6 + Math.abs(off));
              const dx = ex - sx, dy = ey - sy, L2 = dx * dx + dy * dy;
              let u = ((x - sx) * dx + (y - sy) * dy) / L2; u = u < 0 ? 0 : u > 1 ? 1 : u;
              if (Math.hypot(x - (sx + u * dx), y - (sy + u * dy)) < 2.4) over(h.col, 0.85);
            }
          }
        }
        return [R, G, B, A];
      });
    })(),
    // GARDEN — grass mottle (anchor).
    meadow: canvasTile(256, [90, 160, 70], (x, y) => {
      const u = x / 256, v = y / 256;
      return 0.3 + 0.55 * (0.6 * pnoise(u * 4, v * 4, 4, 101) + 0.4 * pnoise(u * 9, v * 9, 9, 107));
    }),
    // GARDEN — a winding dirt path (source-over): a broad S-band, noise-edged.
    dirtPath: canvasTile(512, [150, 110, 66], (x, y) => {
      const u = x / 512, v = y / 512;
      const center = 0.5 + 0.16 * Math.sin(TAU * (v * 2 + 0.1 * Math.sin(TAU * u)));
      const d = Math.abs(u - center);
      return Math.max(0, 0.85 * Math.exp(-(d * d) / (2 * 0.06 * 0.06)) + 0.2 * pnoise(u * 6, v * 6, 6, 113));
    }),
    // GARDEN — flowers + blades (fingerprint). b43 self-review: v1's 14
    // tiny (7-13px) flowers were invisible at phone scale — the meadow's
    // only fingerprint was the grass blades. 10 bigger flowers (11-18px)
    // with a visible centre now.
    flowers: (() => {
      const S = 512, rng = mulberry32(113);
      const cols = [[0.95, 0.72, 0.82], [0.95, 0.85, 0.5], [0.7, 0.78, 0.95], [0.9, 0.55, 0.62]];
      const fl = [];
      for (let i = 0; i < 10; i++) fl.push({ x: 40 + rng() * (S - 80), y: 40 + rng() * (S - 80), r: 11 + rng() * 7, col: cols[(rng() * cols.length) | 0] });
      const blades = [];
      for (let i = 0; i < 40; i++) blades.push({ x: rng() * S, y: rng() * S, h: 7 + rng() * 11 });
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        const over = (c, al) => { if (al <= 0.003) return; R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al); A = al + A * (1 - al); };
        for (const b of blades) {
          let dx = Math.abs(x - b.x); if (dx > S / 2) dx = S - dx;
          let dy = Math.abs(y - b.y); if (dy > S / 2) dy = S - dy;
          if (dx < 1.3 && dy < b.h) over([0.42, 0.72, 0.34], 0.75);
        }
        for (const f of fl) {
          let dx = Math.abs(x - f.x); if (dx > S / 2) dx = S - dx;
          let dy = Math.abs(y - f.y); if (dy > S / 2) dy = S - dy;
          const d = Math.hypot(dx, dy);
          if (d < f.r) over(f.col, 1);
          else if (d < f.r + 1) over([f.col[0] * 0.6, f.col[1] * 0.6, f.col[2] * 0.6], 0.5);
          if (d < f.r * 0.35) over([1, 0.95, 0.6], 0.95);
        }
        return [R, G, B, A];
      });
    })(),
    // MYTH — marble floor (anchor). b43 self-review fold #2: the v1 was ONLY
    // bright cream veins on the dark bg (a single-colour canvasTile), so it read
    // as a cracked-ice MESH, not marble. Now a real floor: a 3×3 grid of large
    // slabs with a subtle per-slab tone + thin dark seams — a flat stone surface
    // the greek key and column ghosts sit ON.
    marble: (() => {
      const S = 256, rng = mulberry32(127);
      const NS = 3, tone = [];
      // b43 fold #2b: ±6% tone read as "identical tiles" at this brightness —
      // widen to a real per-slab stone range (0.80..1.06) so each slab is its
      // own stone, not a copied grid.
      for (let i = 0; i < NS * NS; i++) tone.push(0.80 + rng() * 0.26);
      return objTile(S, (u, v, x, y) => {
        const sx = Math.min(NS - 1, Math.floor(u * NS)), sy = Math.min(NS - 1, Math.floor(v * NS));
        const fx = u * NS - sx, fy = v * NS - sy;
        const t = tone[sy * NS + sx];
        // R43 FE fold #2 (gold-light sub-note): the 0.74/0.68/0.58 base at
        // 0.5×0.55 effective alpha read taupe/"muddy" on the phone — the
        // marble is a LIT stone, so brighten ~8% toward the light and raise
        // the alpha so the floor holds its own presence under the key.
        let r = 0.80 * t, g = 0.73 * t, b = 0.60 * t, a = 0.58;
        if (fx < 0.015 || fy < 0.015) { r = 0.26; g = 0.23; b = 0.18; a = 0.72; } // slab seam
        return [r, g, b, a];
      });
    })(),
    // MYTH — Greek-key meander (source-over): a repeating square-wave border
    // in two horizontal bands. b43 self-review: at full gold it outshouted
    // the marble floor (the frame read as dashed rails) — the colour is a
    // MUTED antique gold now; the layer's alpha does the rest (config 0.5→0.18).
    greekeye: canvasTile(256, [150, 128, 80], (x, y) => {
      const u = x / 256, v = y / 256;
      const bandAt = (c, w) => Math.exp(-((v - c) ** 2) / (2 * w * w));
      const wave = (u) => (Math.floor(u * 12) % 2 === 0) ? 1 : 0.15;
      const inBand = (c) => Math.abs(v - c) < 0.045;
      let t = 0;
      if (inBand(0.25)) t = Math.max(t, wave(u) * 0.9);
      if (inBand(0.75)) t = Math.max(t, wave(u + 0.5) * 0.9);
      return t * 0.7 + 0.3 * (bandAt(0.25, 0.02) + bandAt(0.75, 0.02));
    }),
    // MYTH — marble columns (fingerprint). b43 self-review: v1's bright
    // beige bars at α0.8 made the frame read as GIANT RAILROAD LADDER — the
    // columns must be GHOSTS in the marble (the floor, not the bars): muted
    // stone, soft flutes, the layer's α (config 0.8→0.38) does the rest.
    columns: (() => {
      const S = 512, rng = mulberry32(131);
      const cols = [];
      for (let i = 0; i < 3; i++) cols.push({ x: 0.2 * S + i * 0.3 * S + rng() * 20 - 10, w: 46 + rng() * 14 });
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        const over = (c, al) => { if (al <= 0.003) return; R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al); A = al + A * (1 - al); };
        const stone = [0.55, 0.5, 0.42], flute = [0.4, 0.36, 0.3], base = [0.48, 0.44, 0.36];
        for (const c of cols) {
          let dx = Math.abs(x - c.x); if (dx > S / 2) dx = S - dx;
          if (dx < c.w / 2) {
            over(stone, 0.9);
            // flutes (soft vertical grooves)
            const n = 5;
            for (let f = 0; f < n; f++) {
              const fx = -c.w / 2 + ((f + 0.5) / n) * c.w;
              if (Math.abs(dx - Math.abs(fx)) < 2) over(flute, 0.5);
            }
            // base + capital bands
            let dy = Math.abs(y - 0.85 * S); if (dy > S / 2) dy = S - dy;
            let dy2 = Math.abs(y - 0.12 * S); if (dy2 > S / 2) dy2 = S - dy2;
            if (dy < 12 || dy2 < 12) over(base, 0.9);
          }
        }
        return [R, G, B, A];
      });
    })(),
    // PANTRY — checkered tablecloth (anchor). b43 self-review: v1's 8-cell
    // 0.16/0.5 contrast read as a GIANT BROWN CHESSBOARD (the frame's
    // protagonist). Now 12 cells, closer tones (0.10/0.28) — the cloth is
    // the SURFACE, and the config α (0.30→0.13) keeps it under the crumbs.
    tablecloth: canvasTile(256, [222, 202, 168], (x, y) => {
      const u = x / 256, v = y / 256;
      const cell = (Math.floor(u * 12) + Math.floor(v * 12)) % 2;
      return cell ? 0.10 : 0.28;
    }),
    // PANTRY — crumb mottle (source-over).
    crumbs: canvasTile(256, [200, 170, 120], (x, y) => {
      const u = x / 256, v = y / 256;
      return 0.25 + 0.5 * pnoise(u * 8, v * 8, 8, 137);
    }),
    // PANTRY — plates + utensils (fingerprint). b43 self-review: v1's plates
    // were GIANT PALE BLOBS (53-81px at phone scale) and the "fork/knife"
    // read as chopsticks. Now: 3 small plates drawn as RINGS (a plate from
    // above is a rim with a recessed well, not a filled disc) in a subdued
    // china tone, + a real fork (3 tines) and knife (blade + handle) in
    // muted steel.
    utensils: (() => {
      const S = 512, rng = mulberry32(139);
      const plates = [];
      for (let i = 0; i < 3; i++) plates.push({ x: 110 + rng() * (S - 220), y: 110 + rng() * (S - 220), r: 24 + rng() * 14 });
      const fx = 0.30 * S, fy = 0.32 * S;   // fork, upper-left, pointing up
      const kx = 0.70 * S, ky = 0.72 * S;   // knife, lower-right, pointing up
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        const over = (c, al) => { if (al <= 0.003) return; R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al); A = al + A * (1 - al); };
        const china = [0.82, 0.78, 0.7], well = [0.7, 0.66, 0.58], metal = [0.52, 0.54, 0.58];
        for (const p of plates) {
          let dx = Math.abs(x - p.x); if (dx > S / 2) dx = S - dx;
          let dy = Math.abs(y - p.y); if (dy > S / 2) dy = S - dy;
          const d = Math.hypot(dx, dy);
          if (d < p.r * 0.72) over(well, 0.85);           // the recessed well
          if (d > p.r * 0.72 && d < p.r) over(china, 0.9); // the rim ring
          if (d > p.r && d < p.r + 1.2) over([0.45, 0.42, 0.36], 0.6);
        }
        // fork: 3 tines + neck + handle
        for (const t of [-4, 0, 4])
          if (Math.abs(x - fx - t) < 1.2 && y > fy - 30 && y < fy - 15) over(metal, 0.8);
        if (Math.abs(x - fx) < 4 && y > fy - 16 && y < fy - 10) over(metal, 0.8);
        if (Math.abs(x - fx) < 2 && y > fy - 11 && y < fy + 26) over(metal, 0.8);
        // knife: blade (rounded tip) + handle
        if (Math.abs(x - kx) < 4.5 && y > ky - 26 && y < ky) over(metal, 0.8);
        if (Math.hypot(x - kx, y - (ky - 26)) < 4.5 && y < ky - 26) over(metal, 0.8);
        if (Math.abs(x - kx) < 2.5 && y > ky && y < ky + 26) over(metal, 0.8);
        return [R, G, B, A];
      });
    })(),
  };
}

// easeOutBack (c1 1.70158): the overshoot that makes the gate POP open
// (R41 Art spec).
function easeOutBack(t) {
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

// --- object-draw primitives (R42: the solid-object worlds) -----------------
// candy/starlight/circuit draw FILL + EDGE + flat shade, not halos: the
// shape IS the read (player directive: not everything is a glowy blob).
// Every builder below is PURE CSS-px math — the canvas is in CSS px
// (setTransform(dpr) at the top of draw()), so these are the probe's
// builders verbatim (art-b42 spec §5.1). The fill/stroke helpers take a
// MULTIPLICATIVE alpha on top of the ambient ctx.globalAlpha (it composes
// with the invuln blink bodyA and the Warden phase ph, like the ambient
// alpha already composes with this.core/this.star).
function starPts(x, y, n, ro, ri, rot) {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const a = rot + (i / (n * 2)) * Math.PI * 2;
    const rr = i % 2 === 0 ? ro : ri;
    pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]);
  }
  return pts;
}
// disc points (n-gon approximation of a circle)
function discPts(x, y, r, n = 40) {
  const pts = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; pts.push([x + Math.cos(a) * r, y + Math.sin(a) * r]); }
  return pts;
}
// rounded-rect points (w×h centred, corner radius cr, rotated)
function roundedRectPts(x, y, w, h, cr, rot = 0) {
  cr = Math.min(cr, w / 2, h / 2);
  const hw = w / 2, hh = h / 2;
  const local = (lx, ly) => { const c = Math.cos(rot), s = Math.sin(rot); return [x + lx * c - ly * s, y + lx * s + ly * c]; };
  const pts = []; const corner = (cx, cy, a0) => { for (let i = 0; i <= 4; i++) { const a = a0 + (i / 4) * (Math.PI / 2); pts.push(local(cx + Math.cos(a) * cr, cy + Math.sin(a) * cr)); } };
  corner(-hw + cr, -hh + cr, Math.PI); corner(hw - cr, -hh + cr, 1.5 * Math.PI);
  corner(hw - cr, hh - cr, 0);         corner(-hw + cr, hh - cr, 0.5 * Math.PI);
  return pts;
}
// bottom-half disc points (the flat lower-half shade, lit from above)
function semiDiscPts(x, y, r, n = 24) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI; pts.push([x + Math.cos(a) * r, y + Math.sin(a) * r]); }
  return pts;
}
// wedge (annular pie slice) points — the candy Warden's stripes
function wedgePts(x, y, r0, r1, a0, a1, n = 12) {
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push([x + Math.cos(a0 + ((a1 - a0) * i) / n) * r1, y + Math.sin(a0 + ((a1 - a0) * i) / n) * r1]);
  for (let i = n; i >= 0; i--) pts.push([x + Math.cos(a0 + ((a1 - a0) * i) / n) * r0, y + Math.sin(a0 + ((a1 - a0) * i) / n) * r0]);
  return pts;
}
// tapered triangle (comet tail) from three points
const triPts = (p1, p2, p3) => [p1, p2, p3];

// flat-fill a simple polygon (nonzero), optional additive
function fillPoly(ctx, pts, c, alpha = 1, add = false) {
  if (alpha <= 0) return;
  ctx.save(); ctx.globalAlpha = Math.min(1, ctx.globalAlpha * alpha); ctx.globalCompositeOperation = add ? 'lighter' : 'source-over';
  ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath(); ctx.fill(); ctx.restore();
}
// stroke a polygon outline, width w (CSS px), optional additive
function strokePoly(ctx, pts, w, c, alpha = 1, add = false) {
  ctx.save(); ctx.globalAlpha = Math.min(1, ctx.globalAlpha * alpha); ctx.globalCompositeOperation = add ? 'lighter' : 'source-over';
  ctx.strokeStyle = c; ctx.lineWidth = w; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath(); ctx.stroke(); ctx.restore();
}
// the white sticker / gloss dot — a CSS-px circle. Use this, NOT the
// Renderer's core() (which scales its radius by ss internally → double shrink).
function corePx(ctx, x, y, r, c, alpha = 1) {
  if (alpha <= 0 || r <= 0) return;
  ctx.save(); ctx.globalAlpha = Math.min(1, ctx.globalAlpha * alpha);
  ctx.fillStyle = c;
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  ctx.restore();
}
// a line (CSS px). OPEN path.
function line(ctx, x1, y1, x2, y2, w, c, alpha = 1, add = false) {
  if (alpha <= 0) return;
  ctx.save(); ctx.globalAlpha = Math.min(1, ctx.globalAlpha * alpha); ctx.globalCompositeOperation = add ? 'lighter' : 'source-over';
  ctx.strokeStyle = c; ctx.lineWidth = w; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  ctx.restore();
}
// an arc segment (CSS px), a0→a1 radians. OPEN path.
function strokeArc(ctx, x, y, r, a0, a1, w, c, alpha = 1, add = false) {
  if (alpha <= 0) return;
  ctx.save(); ctx.globalAlpha = Math.min(1, ctx.globalAlpha * alpha); ctx.globalCompositeOperation = add ? 'lighter' : 'source-over';
  ctx.strokeStyle = c; ctx.lineWidth = w;
  ctx.beginPath(); ctx.arc(x, y, r, a0, a1); ctx.stroke();
  ctx.restore();
}

export class Renderer {
  constructor(canvas, game) {
    this.canvas = canvas;
    this.game = game;
    this.ctx = canvas.getContext('2d');
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.bgTime = 0; // background clock; undefined made frame 1 NaN (mote twinkle)
    this.tiles = null; // ground-structure bakes (R41), built lazily on first draw
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    // Small viewports zoom out so the phone sees the arena, not a sliver of it
    // (vs<1 spreads the world; sprites keep their screen size). The old
    // inverted ratio zoomed out on desktop instead — fixed: 390px -> 0.75,
    // 720p -> 1.0. A landscape phone shows a wide, SHORT band, so zoom out a
    // bit more there: the arena was reading as cropped/zoomed (playtest).
    const small = Math.min(w, h);
    // Phone viewports: the short edge maps to the PC's short edge in WORLD
    // units (1080). A landscape phone then shows the SAME arena rectangle
    // the PC shows — 1080 world px tall (vs the PC's 1080) and wider on the
    // sides — and a portrait phone the same scale, taller
    // (playtest b21: "emulate the PC appearance on phone as much as
    // possible; landscape should be very close to PC"). Sprites are drawn
    // at fixed screen size, so zooming out never makes them sub-pixel — it
    // only shows more of the arena, which is exactly the ask.
    // (The fullscreen viewport jump is countered upstream by main.js
    // pinViewport; the R15 zoom clamp is long gone.)
    const div = small < 600 ? 1080 : 520;
    this.vs = Math.min(1, small / div);
    // PROPORTIONALITY (playtest b25: "phone and PC proportionally similar —
    // same for character, same for enemy"): sprites scale with the camera,
    // so the world is the same screen FRACTION on every device. ss = vs
    // (1 on PC → byte-identical; 1/3 on a 360px band → everything at the
    // PC fraction). Floor 0.3 guards sub-pixel on tiny screens.
    this.ss = Math.max(this.vs, 0.3);
    this.game.setCamera(w, h, this.vs);
  }

  draw(dt) {
    const g = this.game;
    const ctx = this.ctx;
    const W = g.viewW, H = g.viewH;
    this.bgTime += dt;
    // The world you're in (R39); neon = the reference skin (R41: dim targets
    // + relight + shape {}, i.e. every default = byte-identical geometry).
    this.skin = SKINS[g.theme] || NEON_SKIN;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const camX = g.player.x, camY = g.player.y;
    let shx = 0, shy = 0;
    if (g.shake > 0.2) { shx = rand(-1, 1) * g.shake * this.ss; shy = rand(-1, 1) * g.shake * this.ss; }
    const vs = this.vs || 1;
    const sx = (wx) => (wx - camX) * vs + W / 2 + shx;
    const sy = (wy) => (wy - camY) * vs + H / 2 + shy;
    const margin = Math.max(W, H) / (2 * vs) + 90;
    const vis = (x, y) => Math.abs(x - camX) < margin && Math.abs(y - camY) < margin;

    this.drawBackground(W, H, camX, camY);

    // The arena wall (R41): the Warden-fight rim. Drawn after the full
    // background, BEFORE all gameplay entities — it occludes the cave but
    // never swallows a sprite (the player is drawn on top).
    this.drawArenaWall(g, W, H, sx, sy);

    // XP motes — the world's own light (skinned). The universal pickup cue
    // is the WARM "want" channel in every world (R41: cool pickups in cool
    // worlds blended into the swarm). `m.relight` (clearField's burst) is
    // THE MOMENT's rising light: whiter core, 2.2× halo, pulsing ring.
    const S = this.ss;
    const moteC = this.skin.mote || '#b6ff9e';
    const relight = this.skin.relight || NEON_SKIN.relight;
    const pickHalo = ((this.skin.shape || {}).pickup || {}).haloMul || 1;
    for (const m of g.motes) {
      if (!vis(m.x, m.y)) continue;
      const x = sx(m.x), y = sy(m.y) + Math.sin(m.bob) * 2 * S;
      const pk = (this.skin.shape || {}).pickup || {};
      if (m.relight) {
        if (pk.object) {
          // R42 fold (FE: the moment frame's white orbs): THE MOMENT's
          // rising light wears the world's form — the field converts to the
          // world's objects (candy/stars/chips), not white orbs. The white
          // pulse ring keeps "light is returning" as the event cue.
          const r = Math.max(m.radius * S * 1.8, 2.2);
          this.glow(x, y, (r * 2.2) / S, relight.color, 0.25);
          this.drawPickupObject(ctx, x, y, r, pk, this.skin.mote || '#b6ff9e');
          if (relight.ring) {
            const pulse = 0.6 + 0.4 * Math.sin(this.bgTime * 6);
            ctx.globalCompositeOperation = 'lighter';
            ctx.strokeStyle = withAlpha(mixHex(relight.color, '#ffffff', 0.5), 0.5 * pulse);
            ctx.lineWidth = Math.max(1, 1.5 * S);
            ctx.beginPath(); ctx.arc(x, y, (m.radius + 6) * S, 0, TAU); ctx.stroke();
            ctx.globalCompositeOperation = 'source-over';
          }
        } else {
          this.glow(x, y, m.radius * 3 * relight.haloMul, relight.color, 0.3 * 1.6);
          this.core(x, y, 2 * relight.coreMul, relight.color);
          if (relight.ring) {
            const pulse = 0.6 + 0.4 * Math.sin(this.bgTime * 6);
            ctx.globalCompositeOperation = 'lighter';
            ctx.strokeStyle = withAlpha(mixHex(relight.color, '#ffffff', 0.5), 0.5 * pulse);
            ctx.lineWidth = Math.max(1, 1.5 * S);
            ctx.beginPath(); ctx.arc(x, y, (m.radius + 6) * S, 0, TAU); ctx.stroke();
            ctx.globalCompositeOperation = 'source-over';
          }
        }
      } else {
        if (pk.object) {
          // B42 solid pickup: a warm "want" OBJECT + a whisper of rim light
          // (a solid world may borrow a little glow — never a halo). A
          // solid object is smaller than a glow halo for the same radius,
          // so ×1.8 keeps the "want" target at the glow worlds' visual size
          // (probe: without it candy's pickup failed the +40 floor, 35.5).
          const col = this.skin.mote || '#b6ff9e';
          const r = Math.max(m.radius * S * 1.8, 2.2);            // CSS px (probe-verified)
          this.glow(x, y, (r * 2.2) / S, col, 0.15);             // rim light (glow scales by S internally)
          this.drawPickupObject(ctx, x, y, r, pk, col);
        } else {
          this.glow(x, y, m.radius * 3 * pickHalo, moteC, 0.3);
          this.core(x, y, 2, moteC);
        }
      }
    }

    // Player projectiles — warm gold streaks (yours: fast, sharp; skinned).
    // shape.proj (R41): the world's cut of YOUR light — stretch × wide
    // (neon shape {} → ×1/×1, byte-identical).
    const projC = this.skin.proj || null;
    const pshpP = (this.skin.shape || {}).proj || {};
    const stretchM = pshpP.stretchMul ?? 1, wideM = pshpP.wideMul ?? 1;
    for (const p of g.projectiles) {
      if (!vis(p.x, p.y)) continue;
      const x = sx(p.x), y = sy(p.y);
      const ang = Math.atan2(p.vy, p.vx);
      const r = p.radius * S;
      const gs = glowSprite(projC || p.color);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.95;
      ctx.translate(x, y); ctx.rotate(ang); ctx.scale(1.8 * stretchM, 0.85 * wideM);
      ctx.drawImage(gs, -r * 3.4, -r * 3.4, r * 6.8, r * 6.8);
      ctx.restore();
      // World-unit radius: core() scales by ss internally — passing the
      // pre-scaled r shrank the core to r·S² on phones (QA R41).
      this.core(x, y, p.radius * (p.crit ? 1.15 : 0.9), '#ffffff');
    }

    // Enemy projectiles — soft puffs (theirs: slow, soft)
    for (const p of g.enemyProjectiles) {
      if (!vis(p.x, p.y)) continue;
      const x = sx(p.x), y = sy(p.y);
      const r = p.radius;
      this.glow(x, y, r * 3.2, p.color, 0.85);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = withAlpha(p.color, 0.55);
      ctx.beginPath(); ctx.arc(x, y, r * 0.9 * S, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(20,0,22,0.6)';
      ctx.beginPath(); ctx.arc(x, y, r * 0.45 * S, 0, TAU); ctx.fill();
    }

    for (const e of g.enemies) { if (vis(e.x, e.y)) this.drawEnemy(e, sx(e.x), sy(e.y), sx, sy); }

    // The fired shockwave is a WORLD hazard, not Warden art: it keeps
    // simulating up to ~0.65s after its caster dies (the most common kill
    // moment — you're right next to it). Drawn here so it can never vanish
    // while still lethal. (QA R28: ring drawn in the Warden case was
    // invisible-damage when the boss dropped mid-ring.)
    const sw = g.shockwave;
    if (sw) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = withAlpha('#ff5252', Math.max(0, 1 - 0.7 * sw.r / sw.max) * 0.8); // floor 0.24: a player at the zone edge must still see the wave arrive
      ctx.lineWidth = Math.max(2, 10 * S);
      ctx.beginPath(); ctx.arc(sx(sw.x), sy(sw.y), Math.max(1, sw.r * S), 0, TAU); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    }

    // THE DESCENT (R41): the fourth universal legibility cue. Opened on a
    // Warden's death — a gate, not a pickup. Theme-neutral cool white in
    // every world: the descent belongs to every world, not to one of them.
    // Off-screen: a cool-white edge chevron — the exact twin of the red
    // threat chevron. "Red = don't go, white = go."
    if (g.portal) {
      this.drawPortal(g, sx, sy, W, H);
    }

    this.drawPlayer(g.player, sx, sy, g.streakMult, g.glow / CFG.glow.max, g.dimT, g.beaconTint());

    for (const pt of g.particles) {
      if (!vis(pt.x, pt.y)) continue;
      const x = sx(pt.x), y = sy(pt.y);
      const a = Math.max(0, pt.life / pt.maxLife);
      this.glow(x, y, pt.size * 3, pt.color, a * 0.9);
    }

    this.drawOffscreenThreats(g, W, H, sx, sy);
    this.drawForeground(g, W, H, sx, sy);

    // Glow: as your light fails, the dark closes in — and while you're dim it
    // keeps breathing, so the state has a pulse, not just a static gradient.
    const gf = g.glow / CFG.glow.max;
    if (gf < 1) {
      let va = (1 - gf) * 0.65;
      if (g.dim) va += 0.1 + 0.06 * Math.sin(this.bgTime * 2.6);
      const grad = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * (0.15 + 0.3 * gf), W / 2, H / 2, Math.max(W, H) * 0.72);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, `rgba(0,0,0,${Math.min(0.9, va).toFixed(3)})`);
      ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    }
  }

  // Off-screen Warden: a pulsing edge chevron pointing at it, and a red edge
  // flash while it telegraphs. On a phone the arena is a sliver, so the boss
  // must stay findable and its charge readable from anywhere.
  drawOffscreenThreats(g, W, H, sx, sy) {
    const ctx = this.ctx;
    const S = this.ss;
    const w = g.enemies.find((e) => e.boss);
    if (!w) return;
    const x = sx(w.x), y = sy(w.y);
    const m = 34;
    if (x <= -m || x > W + m || y <= -m || y > H + m) {
      const cx = Math.max(m, Math.min(W - m, x));
      const cy = Math.max(m, Math.min(H - m, y));
      const a = Math.atan2(y - H / 2, x - W / 2);
      const pulse = 0.55 + 0.35 * Math.sin(this.bgTime * 6);
      ctx.save();
      ctx.translate(cx, cy); ctx.rotate(a);
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = withAlpha('#ff5252', pulse);
      ctx.beginPath(); ctx.moveTo(18 * S, 0); ctx.lineTo(-9 * S, 11 * S); ctx.lineTo(-9 * S, -11 * S); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    if (w.state === 'telegraph') {
      const a = 0.22 + 0.2 * Math.sin(this.bgTime * 20);
      const e = 6 * S;
      ctx.strokeStyle = withAlpha('#ff5252', a);
      ctx.lineWidth = Math.max(2, 12 * S);
      ctx.strokeRect(e, e, W - 2 * e, H - 2 * e);
    }
  }

  // THE DESCENT portal (R41 Art spec, probe-verified): the fourth universal
  // legibility cue — THE DESCENT. Theme-neutral cool white in every world.
  //   1. opening disc — source-over: it OCCLUDES the ground (a hole of
  //      light, a threshold, not a stroke); the edge fades to 0 so the disc
  //      melts into its halo (a hard rim read as a painted sticker — refused)
  //   2. breathing halo — the gate's presence, the brightest thing in the
  //      empty post-kill room
  //   3. counter-rotating arcs — the gate is alive
  //   4. tick ring — "a walkable opening, not a dot"
  //   5. open flash — once, when the grow-in completes
  // 0.6 s grow-in with a back-overshoot: the gate POPS open.
  drawPortal(g, sx, sy, W, H) {
    const ctx = this.ctx;
    const S = this.ss;
    const V = CFG.portal.visual;
    const p = g.portal;
    const px = sx(p.x), py = sy(p.y);
    const gr = Math.min(1, p.t / V.grow);
    const R = CFG.portal.r * S * (0.4 + 0.6 * easeOutBack(gr));
    const col = V.color;
    const pObj = ((this.skin.shape || {}).portal || {}).object;
    const isObj = this.skin.material === 'object';
    if (isObj && pObj) {
      // R42 fold (FE: "the white-hot blob — the last blob in the game"):
      // the moment frame's white orb was THIS disc. In the solid worlds the
      // gate wears the world's form — a flat object, not a hole of white
      // light. The flat fill occludes the ground like the disc did.
      this.drawPortalObject(px, py, R, gr, pObj);
    } else {
      // 1. opening disc (source-over: it eats the ground texture)
      const grad = ctx.createRadialGradient(px, py, 0, px, py, R * 1.5);
      grad.addColorStop(0, withAlpha(col, V.discA * 1.15 * gr));
      grad.addColorStop(0.4, withAlpha(col, V.discA * 0.85 * gr));
      grad.addColorStop(1, withAlpha(col, 0));
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(px, py, R * 1.5, 0, TAU); ctx.fill();
    }
    // 2. halo (additive, breathing) — glow() scales by ss, so pass the
    // pre-ss radius (CFG.portal.r, not the screen-space R). Object worlds:
    // a TIGHT rim, not a halo — the solid gate is the read (R42 fold).
    const haloMul = isObj ? 0.45 : 1, haloRMul = isObj ? 0.65 : 1;
    this.glow(px, py, CFG.portal.r * V.haloR * haloRMul * (1 + 0.12 * Math.sin(this.bgTime * V.breath)), V.halo, V.haloA * haloMul * gr);
    // 3. counter-rotating arcs (thick, bright)
    const spin = this.bgTime * V.spin;
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = withAlpha(col, 0.9 * gr);
    ctx.lineWidth = Math.max(2, V.ringW * S);
    ctx.beginPath(); ctx.arc(px, py, R, spin, spin + 4.4); ctx.stroke();
    ctx.strokeStyle = withAlpha(col, 0.8 * gr);
    ctx.beginPath(); ctx.arc(px, py, R * 0.82, -spin * V.spin2, -spin * V.spin2 + 3.6); ctx.stroke();
    // 4. tick ring: 8 marks just outside the gate
    ctx.strokeStyle = withAlpha(col, 0.7 * gr);
    ctx.lineWidth = Math.max(1, 3 * S);
    for (let i = 0; i < 8; i++) {
      const a = spin * 0.5 + (i / 8) * TAU;
      ctx.beginPath();
      ctx.moveTo(px + Math.cos(a) * R * 1.18, py + Math.sin(a) * R * 1.18);
      ctx.lineTo(px + Math.cos(a) * R * 1.34, py + Math.sin(a) * R * 1.34);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
    // 5. open flash: once, at grow completion. Object worlds: a FLAT
    // expanding ring — the gate still POPS, without a white orb (R42 fold).
    const openT = p.t - V.grow;
    if (openT >= 0 && openT < V.openFlash.life) {
      const k = 1 - openT / V.openFlash.life;
      if (isObj) {
        ctx.strokeStyle = withAlpha(col, 0.55 * k);
        ctx.lineWidth = Math.max(1, (2 + 5 * k) * S);
        ctx.beginPath(); ctx.arc(px, py, R * (1.05 + openT * 2), 0, TAU); ctx.stroke();
      } else this.glow(px, py, CFG.portal.r * V.openFlash.r * (1 + openT * 2), col, V.openFlash.a * k);
    }
    // Off-screen: the cool-white twin of the threat chevron. The gate
    // spawned 260px away — you walk toward it; if you turn around it must
    // stay findable. (drawOffscreenThreats is the red twin: don't go.)
    const m = V.edge.m;
    if (px <= -m || px > W + m || py <= -m || py > H + m) {
      const cx = Math.max(m, Math.min(W - m, px));
      const cy = Math.max(m, Math.min(H - m, py));
      const a = Math.atan2(py - H / 2, px - W / 2);
      const al = V.edge.aBase + V.edge.aAmp * Math.sin(this.bgTime * V.edge.pulse);
      this.glow(cx, cy, V.edge.glowR, col, 0.3 * al);
      ctx.save();
      ctx.translate(cx, cy); ctx.rotate(a);
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = withAlpha(col, al);
      const sz = V.edge.size * S;
      ctx.beginPath();
      ctx.moveTo(sz, 0); ctx.lineTo(-sz * 0.36, sz * 0.42); ctx.lineTo(-sz * 0.36, -sz * 0.42);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }

  // THE DESCENT gate object (R42 fold): the portal's core in the solid
  // worlds — the fourth universal cue wears the world's form. Flat fill
  // (source-over, occludes the ground like the old disc did) + constant
  // dark edge; the universal gate grammar (halo rim, counter-rotating
  // arcs, tick ring, off-screen chevron) stays around it. R is the
  // screen-space gate radius (eased); the body sits inside the arcs.
  drawPortalObject(px, py, R, gr, obj) {
    const ctx = this.ctx;
    const S = this.ss;
    const t = this.bgTime;
    const r = R * 0.8;
    if (obj === 'candyGate') { // a giant lollipop — the descent, unwrapped
      const body = discPts(px, py, r);
      fillPoly(ctx, body, '#fff4f6', 0.95 * gr);
      const rot = t * 0.4;
      for (let i = 0; i < 5; i++)
        fillPoly(ctx, wedgePts(px, py, r * 0.18, r * 0.9, rot + i * TAU / 5, rot + i * TAU / 5 + 0.5), '#ff9ac4', 0.85 * gr);
      strokePoly(ctx, body, Math.max(1, 2.5 * S), '#471526', 0.9 * gr);
      corePx(ctx, px, py, r * 0.25, '#ffffff', 0.95 * gr);
    } else if (obj === 'starGate') { // a star gate — 12 flat two-tone rays + a gold star
      for (let i = 0; i < 12; i++) {
        const a = t * 0.5 + (i / 12) * TAU;
        const x0 = px + Math.cos(a) * r * 0.5, y0 = py + Math.sin(a) * r * 0.5;
        const x1 = px + Math.cos(a) * r * 1.08, y1 = py + Math.sin(a) * r * 1.08;
        line(ctx, x0, y0, x1, y1, Math.max(2, 5 * S), '#101226', 0.7 * gr, false);
        line(ctx, x0, y0, x1, y1, Math.max(1, 2.5 * S), '#cfeaff', 0.9 * gr, false);
      }
      const pts = starPts(px, py, 4, r * 0.66, r * 0.32, t * 0.6);
      fillPoly(ctx, pts, '#ffc94d', 0.95 * gr);
      strokePoly(ctx, pts, Math.max(1, 1.5 * S), '#252a52', 0.9 * gr);
      corePx(ctx, px, py, r * 0.22, '#ffffff', 0.95 * gr);
    } else if (obj === 'socketGate') { // a gold socket — plug into the descent
      const half = r * 0.72;
      const pinC = '#b78c40', edgeC = '#101a22';
      for (const o of [-0.55, 0, 0.55]) {
        for (const s of [-1, 1]) {
          fillPoly(ctx, roundedRectPts(px + o * half, py + s * (half + r * 0.16), r * 0.16, r * 0.26, r * 0.05), pinC, 0.95 * gr);
          fillPoly(ctx, roundedRectPts(px + s * (half + r * 0.16), py + o * half, r * 0.26, r * 0.16, r * 0.05), pinC, 0.95 * gr);
        }
      }
      const body = roundedRectPts(px, py, half * 2, half * 2, r * 0.16);
      fillPoly(ctx, body, '#c9a052', 0.95 * gr);
      strokePoly(ctx, body, Math.max(1, 2.5 * S), edgeC, 0.9 * gr);
      fillPoly(ctx, roundedRectPts(px, py, r * 0.55, r * 0.55, r * 0.08), '#fff8e0', 0.9 * gr);
    } else if (obj === 'currentGate') { // a whirlpool — the current pulls you down
      // R43 FE fold #4: the v1's 3 concentric arcs read as "a generic portal
      // ring," the least-working of the four gate icons. Now a true VORTEX: 3
      // spiral arms winding inward and rotating — the current visibly pulls
      // toward the dark "down" centre, with bubbles being drawn in.
      const rot = t * 0.8;
      for (let arm = 0; arm < 3; arm++) {
        const off = arm * TAU / 3;
        ctx.beginPath();
        for (let s2 = 0; s2 <= 22; s2++) {
          const f = s2 / 22; // 0 (outer) -> 1 (centre)
          const rad = r * (0.95 - f * 0.8);
          const a = rot + off + f * 2.3; // winds inward as it tightens
          const x = px + Math.cos(a) * rad, y = py + Math.sin(a) * rad;
          if (s2 === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = withAlpha(arm % 2 ? '#9fe8f0' : '#bfeef5', (0.7 - arm * 0.1) * gr);
        ctx.lineWidth = Math.max(1.5, 3 * S);
        ctx.stroke();
      }
      for (let i = 0; i < 5; i++) { // bubbles being sucked in
        const f = (t * 0.3 + i * 0.2) % 1;
        const a = rot * 0.6 + i * 1.7, rad = r * (0.9 - f * 0.7);
        corePx(ctx, px + Math.cos(a) * rad, py + Math.sin(a) * rad, r * 0.06 * (1 - f * 0.5), '#ffffff', 0.7 * gr);
      }
      fillPoly(ctx, discPts(px, py, r * 0.2), '#04141c', 0.8 * gr); // the dark "down"
      corePx(ctx, px, py, r * 0.09, '#bfeef5', 0.9 * gr);
    } else if (obj === 'flowerGate') { // a flower — the garden opens for you
      const rot = t * 0.3;
      for (let i = 0; i < 6; i++) {
        const a = rot + (i / 6) * TAU, petal = discPts(px + Math.cos(a) * r * 0.55, py + Math.sin(a) * r * 0.55, r * 0.4);
        fillPoly(ctx, petal, '#ffd0e8', 0.85 * gr);
        strokePoly(ctx, petal, Math.max(1, 1.5 * S), '#7a3a52', 0.7 * gr);
      }
      const c = discPts(px, py, r * 0.35);
      fillPoly(ctx, c, '#ffd848', 0.95 * gr); strokePoly(ctx, c, Math.max(1, 1.5 * S), '#7a5a1a', 0.8 * gr);
      corePx(ctx, px, py, r * 0.16, '#ffffff', 0.9 * gr);
    } else if (obj === 'columnGate') { // a laurel wreath — the temple opens
      const rot = t * 0.25;
      for (let i = 0; i < 14; i++) {
        const a = rot + (i / 14) * TAU;
        fillPoly(ctx, roundedRectPts(px + Math.cos(a) * r * 0.6, py + Math.sin(a) * r * 0.6, r * 0.16, r * 0.42, r * 0.06, a + Math.PI / 2), '#d8c888', 0.85 * gr);
      }
      const c = discPts(px, py, r * 0.32);
      fillPoly(ctx, c, '#ffd848', 0.95 * gr); strokePoly(ctx, c, Math.max(1, 1.5 * S), '#7a5a1a', 0.8 * gr);
      corePx(ctx, px, py, r * 0.15, '#ffffff', 0.9 * gr);
    } else if (obj === 'plateGate') { // a plate — the picnic sets the place
      const body = discPts(px, py, r * 0.9);
      fillPoly(ctx, body, '#f4f0e8', 0.9 * gr); strokePoly(ctx, body, Math.max(1.5, 3 * S), '#c8b898', 0.9 * gr);
      strokePoly(ctx, discPts(px, py, r * 0.62), Math.max(1, 2 * S), '#d8ccb0', 0.8 * gr);
      line(ctx, px, py + r * 0.35, px, py - r * 0.2, Math.max(1.5, 2.5 * S), '#b0a890', 0.8 * gr);
      for (const off of [-1, 0, 1]) line(ctx, px + off * r * 0.1, py - r * 0.2, px + off * r * 0.1, py - r * 0.4, Math.max(1, 1.5 * S), '#b0a890', 0.8 * gr);
      corePx(ctx, px, py, r * 0.14, '#ffffff', 0.9 * gr);
    }
  }

  // The solid pickup object (B42; R42: shared by the steady pickup and the
  // relight burst — THE MOMENT's rising light wears the world's form).
  // r CSS px.
  drawPickupObject(ctx, x, y, r, pk, col) {
    const S = this.ss;
    const t = this.bgTime;
    const edge = mixHex(col, '#000000', 0.35);
    if (pk.object === 'wrapCandy') {
      // R43 fold (FE b42 carry-over 2b): the relight motes' wrapper is STRONG
      // — both twist ends, wider, darker, plus a crease band across the body
      // (the wrap's fold line). At the moment-frame size a single faint
      // triangle read as a bump, not a wrapper.
      fillPoly(ctx, triPts([x - r * 0.95, y], [x - r * 1.7, y - r * 0.65], [x - r * 1.7, y + r * 0.65]), mixHex(col, '#000000', 0.45));
      fillPoly(ctx, triPts([x + r * 0.95, y], [x + r * 1.7, y - r * 0.65], [x + r * 1.7, y + r * 0.65]), mixHex(col, '#000000', 0.45));
      const body = discPts(x, y, r);
      fillPoly(ctx, body, col); strokePoly(ctx, body, Math.max(0.75, S), edge);
      strokePoly(ctx, roundedRectPts(x, y, r * 0.16, r * 1.85, r * 0.08), Math.max(0.75, 1.2 * S), mixHex(col, '#000000', 0.4), 0.9); // the crease
      corePx(ctx, x - r * 0.3, y - r * 0.3, r * 0.45, '#ffffff');
    } else if (pk.object === 'starPick') {
      const pts = starPts(x, y, 5, r * 1.15, r * 0.5, t * 0.5);
      fillPoly(ctx, pts, col); strokePoly(ctx, pts, Math.max(0.75, S), edge);
      corePx(ctx, x - r * 0.25, y - r * 0.3, r * 0.32, '#ffffff');
    } else if (pk.object === 'padPick') {
      const sq = roundedRectPts(x, y, r * 1.5, r * 1.5, r * 0.4, t * 0.3);
      fillPoly(ctx, sq, col); strokePoly(ctx, sq, Math.max(0.75, S), edge);
      fillPoly(ctx, roundedRectPts(x, y, r * 0.7, r * 0.7, r * 0.2, t * 0.3), mixHex(col, '#ffffff', 0.5), 0.9);
    } else if (pk.object === 'pearl') {
      const body = discPts(x, y, r);
      fillPoly(ctx, body, col); strokePoly(ctx, body, Math.max(0.75, S), edge);
      corePx(ctx, x - r * 0.3, y - r * 0.3, r * 0.4, '#ffffff');
    } else if (pk.object === 'berry') {
      line(ctx, x, y - r * 0.8, x, y - r * 1.3, Math.max(0.75, S), mixHex(col, '#000000', 0.3));
      const body = discPts(x, y, r * 0.95);
      fillPoly(ctx, body, col); strokePoly(ctx, body, Math.max(0.75, S), edge);
      corePx(ctx, x - r * 0.3, y - r * 0.3, r * 0.35, '#ffffff');
    } else if (pk.object === 'coin') {
      const body = discPts(x, y, r);
      fillPoly(ctx, body, col); strokePoly(ctx, body, Math.max(0.75, S), edge);
      strokePoly(ctx, discPts(x, y, r * 0.7), Math.max(0.75, S), mixHex(col, '#ffffff', 0.4), 0.8);
      corePx(ctx, x - r * 0.28, y - r * 0.28, r * 0.28, '#ffffff');
    } else if (pk.object === 'sugarCube') {
      const sq = roundedRectPts(x, y, r * 1.3, r * 1.3, r * 0.3, t * 0.3);
      fillPoly(ctx, sq, col); strokePoly(ctx, sq, Math.max(0.75, S), edge);
      corePx(ctx, x - r * 0.25, y - r * 0.25, r * 0.3, '#ffffff');
    }
  }

  // The arena wall (R41 Art spec, probe-verified): the Warden-fight rim —
  // the cave closes a room around the fight. Each world's ground treatment
  // made literal at the rim (ember: obsidian + magma cracks; frost: ice
  // pillars; abyss: pressure-dark with light bending around it; inkwell:
  // the edge of the study; neon: obsidian ring with a cool seam).
  // ENVIRONMENT by the legibility grammar: never hazard-red, never
  // pickup-shaped, rim+pulse under the world's pickup floor (probe §6).
  //   rise-in:  arena.t 0 → riseIn s: the ring closes in from r·1.06 → r,
  //             smoothstep alpha 0 → 1 (weight, not urgency), then a short
  //             "the room seals" rim flash.
  //   ambient:  a slow pulse travels the rim — the wall's own life.
  //   waiting:  once the gate opens (Warden dead) the pulse eases onto the
  //             portal's angle over ~3 s and breathes with the gate — the
  //             light flows to the door.
  drawArenaWall(g, W, H, sx, sy) {
    const arena = g.arena;
    if (!arena) return;
    const ctx = this.ctx;
    const S = this.ss;
    const AW = CFG.arena.wall;
    const wall = (CFG.themes.worlds[g.theme] || CFG.themes.neonEnv).wall;
    if (!wall) return;
    const riseT = Math.min(1, arena.t / AW.riseIn);
    const ease = riseT * riseT * (3 - 2 * riseT);
    const R = arena.r * S * (1 + 0.06 * (1 - riseT)); // closes in
    const ax = sx(arena.x), ay = sy(arena.y);
    // cull: the ring fully off-screen costs nothing (usually only the near
    // arc is on screen — the camera follows the player)
    const m = wall.bandW + 20;
    if (ax + R + m < 0 || ax - R - m > W || ay + R + m < 0 || ay - R - m > H) return;
    // structural band (source-over: a solid wall OCCLUDES the background —
    // probe ΔL −26 to −53 against the lit pocket: the room closes)
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = ease;
    ctx.strokeStyle = `rgb(${wall.band[0]},${wall.band[1]},${wall.band[2]})`;
    ctx.lineWidth = wall.bandW;
    ctx.beginPath(); ctx.arc(ax, ay, R, 0, TAU); ctx.stroke();
    // per-world surface detail (deterministic per angle: a stone wall, not a pattern)
    const detail = wall.detail;
    if (detail === 'seam' || detail === 'crack' || detail === 'pillar') {
      const n = Math.round((TAU * R) / wall.detailGap);
      ctx.strokeStyle = wall.detailRgb;
      ctx.lineWidth = Math.max(0.75, wall.detailW);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + 0.13;
        const h1 = Math.abs(Math.sin(i * 12.9898 + 78.233) * 43758.5453) % 1;
        if (detail === 'crack' && h1 > 0.55) continue; // cracks are irregular, sparse
        const len = (detail === 'pillar' ? 9 + h1 * 9 : 5 + h1 * 5);
        const r0 = R + (detail === 'seam' ? wall.bandW * 0.45 : -wall.bandW * 0.28);
        const dr = detail === 'pillar' ? -len : len; // pillars stand inside
        ctx.globalCompositeOperation = wall.detailAdd ? 'lighter' : 'source-over';
        ctx.globalAlpha = wall.detailA * ease;
        ctx.beginPath();
        ctx.moveTo(ax + Math.cos(a) * r0, ay + Math.sin(a) * r0);
        ctx.lineTo(ax + Math.cos(a) * (r0 + dr), ay + Math.sin(a) * (r0 + dr));
        ctx.stroke();
      }
    } else if (detail === 'farlight') {
      // a wide soft outer ring — light bending around the pressure-dark
      ctx.globalCompositeOperation = wall.detailAdd ? 'lighter' : 'source-over';
      ctx.globalAlpha = wall.detailA * ease;
      ctx.strokeStyle = wall.detailRgb;
      ctx.lineWidth = wall.detailW;
      ctx.beginPath(); ctx.arc(ax, ay, R + wall.bandW * 0.75, 0, TAU); ctx.stroke();
    } else if (detail === 'inkline') {
      // the study's edge: a thin ink line inside the wood/paper band
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = wall.detailA * ease;
      ctx.strokeStyle = wall.detailRgb;
      ctx.lineWidth = Math.max(0.75, wall.detailW * 0.6);
      ctx.beginPath(); ctx.arc(ax, ay, R - wall.bandW * 0.72, 0, TAU); ctx.stroke();
    }
    // the static rim is a DIM definition line (bright static rim + pulse
    // made the wall the protagonist — refused); the pulse is the wall's light
    const rimRadius = wall.rimSide === 'outer' ? R + wall.bandW * 0.5 : R - wall.bandW * 0.5;
    ctx.globalCompositeOperation = wall.rimAdd ? 'lighter' : 'source-over';
    ctx.globalAlpha = wall.rimA * ease;
    ctx.strokeStyle = wall.rim;
    ctx.lineWidth = Math.max(1, wall.rimW);
    ctx.beginPath(); ctx.arc(ax, ay, rimRadius, 0, TAU); ctx.stroke();
    // travelling pulse
    const waiting = !!g.portal; // the Warden is dead: the waiting room
    const portalAngle = waiting ? Math.atan2(g.portal.y - arena.y, g.portal.x - arena.x) : null;
    let pulseA;
    let br = 1;
    if (waiting && portalAngle != null) {
      // ease onto the portal's angle, then breathe with the gate
      const base = (this.bgTime * AW.pulseSpeed * 0.3) % TAU;
      let d = ((portalAngle - base) % TAU + TAU) % TAU;
      if (d > Math.PI) d -= TAU;
      const near = Math.max(0, 1 - Math.abs(d) / 1.2);
      pulseA = base + d * near * near * (0.2 + 0.8 * Math.min(1, Math.max(0, arena.t - 1) / 3));
      br = 1 + 0.25 * Math.sin(this.bgTime * CFG.portal.visual.breath);
    } else {
      pulseA = (this.bgTime * AW.pulseSpeed) % TAU;
    }
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = wall.pulseA * ease * br;
    ctx.strokeStyle = wall.pulse;
    ctx.lineWidth = Math.max(1.5, wall.rimW + 1.5);
    ctx.beginPath(); ctx.arc(ax, ay, rimRadius, pulseA - AW.pulseWidth, pulseA + AW.pulseWidth); ctx.stroke();
    // the "room seals" flash after the rise-in lands
    if (arena.t > AW.riseIn && arena.t < AW.riseIn + AW.sealFlash) {
      const k = 1 - (arena.t - AW.riseIn) / AW.sealFlash;
      ctx.globalAlpha = AW.sealA * k;
      ctx.strokeStyle = wall.pulse;
      ctx.lineWidth = wall.bandW + 8;
      ctx.beginPath(); ctx.arc(ax, ay, R, 0, TAU); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // Radii are PC-pixel sizes, scaled by ss so sprites keep their PC screen
  // fraction on phones (proportional parity). Floors keep them visible.
  glow(x, y, r, color, alpha) {
    const ctx = this.ctx;
    r = Math.max(r * this.ss, 0.5);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = alpha;
    ctx.drawImage(glowSprite(color), x - r, y - r, r * 2, r * 2);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
  core(x, y, r, color) {
    const ctx = this.ctx;
    r = Math.max(r * this.ss, 0.75);
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }
  poly(x, y, r, sides, rot) {
    const ctx = this.ctx;
    r = r * this.ss;
    ctx.beginPath();
    for (let i = 0; i < sides; i++) {
      const a = rot + (i / sides) * TAU;
      const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.closePath();
  }
  // n-pointed star (alternating ro/ri radii) — the R41 shape-language
  // primitive (spiked motes/husks/spitters, the frost diamond segments).
  star(x, y, n, ro, ri, rot, color, alpha = 1) {
    const ctx = this.ctx;
    ro = ro * this.ss; ri = ri * this.ss;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = rot + (i / (n * 2)) * TAU;
      const rr = i % 2 === 0 ? ro : ri;
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  drawBackground(W, H, camX, camY) {
    const ctx = this.ctx;
    const g = this.game;
    const cx = W / 2, cy = H / 2;

    // Cave base: a themed world (R39) owns its own cave — no per-depth ramp
    // (the world IS the identity; the descent flash + toast sell the
    // transition). Neon keeps the original behavior: the biome tint shifts
    // hue as you descend, t = 0 at depth 1. The ENVIRONMENT tables (ground
    // structure, dust, wall, vignette) come from `neonEnv` for neon and from
    // the world's own entry otherwise (R41 Art spec, probe-verified):
    // brightness is identity, and every layer is VISIBLE on the phone —
    // the "invisible background" reports (×2) killed the old whisper budget.
    const tw = CFG.themes.worlds[g.theme];
    const env = tw || CFG.themes.neonEnv;
    let bg0, bg1;
    if (tw) {
      bg0 = tw.bg0; bg1 = tw.bg1;
    } else {
      const t = Math.min(1, (g.depth - 1) / 8) * 0.3;
      bg0 = t ? mixHex(CFG.palette.bg0, hslHex(g.depthColorHue(), 0.45, 0.3), t) : CFG.palette.bg0;
      bg1 = t ? mixHex(CFG.palette.bg1, hslHex(g.depthColorHue(), 0.5, 0.16), t) : CFG.palette.bg1;
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = bg0;
    ctx.fillRect(0, 0, W, H);

    let grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.62);
    grad.addColorStop(0, bg1);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);

    // ambient tint (the world's hue for themed worlds, the depth ramp for neon)
    const dc = g.depthColor();
    grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.55);
    grad.addColorStop(0, withAlpha(dc, 0.09));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);

    // Ground structure (R41): the world's precomputed tiles, tiled with slow
    // camera parallax — z slower than every mote (< 0.15), so this is the
    // deep ground, not the midground. Scaled by bs like the motes (R26 phone
    // parity); `vis` is the small-screen compensation (×1.5 at the 360px
    // band, ×1.0 on PC): small screens lose contrast + AA coverage, so the
    // ground's alpha pays for it the way the text floors do.
    const bs = Math.max(0.5, Math.min(1, W / 1920));
    const vis = 1 + (1 - bs);
    if (!this.tiles) this.tiles = makeTiles();
    for (const L of env.ground) {
      const tile = this.tiles[L.tile];
      const s = L.s * bs;
      const ox = (((camX * L.z + this.bgTime * L.drift[0]) % s) + s) % s;
      const oy = (((camY * L.z + this.bgTime * L.drift[1]) % s) + s) % s;
      ctx.globalCompositeOperation = L.add ? 'lighter' : 'source-over';
      // Clamp: the canvas spec IGNORES a globalAlpha set outside [0,1] (the
      // attribute keeps its PREVIOUS value) — on the phone vis=1.5 pushed the
      // inkwell wash (0.85) to 1.275 and it silently drew at the grain
      // layer's 0.105: the study's ink blots washed out to flat brown.
      ctx.globalAlpha = Math.min(1, L.alpha * vis);
      const nx = Math.ceil(W / s) + 1, ny = Math.ceil(H / s) + 1;
      for (let ix = 0; ix < nx; ix++)
        for (let iy = 0; iy < ny; iy++)
          ctx.drawImage(tile, ix * s - ox, iy * s - oy, s, s);
    }
    ctx.globalAlpha = 1;

    // parallax dust. Screen-space, so it scales with the screen (bs) to keep
    // its PC subtlety on phones (playtest b19). Radius floored at 2.8 (pre-ss)
    // so the smallest mote is a soft ~2px dust disc on the 360px band instead
    // of a 1px hard dot (R37). Color/alpha are the world's (R41): dust peaks
    // at 4-8 ΔL on every base — present, never pickup-shaped.
    for (const m of BG_MOTES) {
      const px = ((m.x * W - camX * m.z) % W + W) % W;
      const py = ((m.y * H - camY * m.z) % H + H) % H;
      const twk = 0.4 + 0.6 * Math.abs(Math.sin(this.bgTime * 0.8 + m.tw));
      this.glow(px, py, Math.max(m.r * 4 * bs, 2.8), env.dust.color, env.dust.alpha * twk * m.z * 2 * vis);
    }
    ctx.globalCompositeOperation = 'source-over';

    // Signature beat (R40): the world's ambient motion — the thing that
    // makes a world a place. Pure function of bgTime; pays the same `vis`
    // small-screen compensation as the wall. Drawn before the edge vignette
    // so the vignette darkens the beat like everything else (depth).
    const beat = BEATS[g.theme];
    if (beat) {
      if (beat.pulse) { // the deep pulse (abyss): a slow radial breath
        const p = 0.5 + 0.5 * Math.sin(this.bgTime * TAU / beat.pulse.period);
        // R41: 0.4 black-mix (was 0.6) — at 0.6 the breath sat at the edge
        // of perceptibility on the dark base; 0.4 clears the +9 ΔL floor.
        const pc = mixHex(hslHex(tw.hue, 0.9, 0.62), '#000000', 0.4);
        grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.7);
        // alpha = base + base*p (R40 Art spec; FE caught the shipped 0.5x
        // factor — at half amplitude the breath was at the edge of
        // perceptibility, worst on bright phones).
        grad.addColorStop(0, withAlpha(pc, beat.pulse.base * (1 + p)));
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
      }
      for (const b of beatSeeds(g.theme)) {
        const px = ((b.x * W + b.vx * this.bgTime) % W + W) % W;
        const py = ((b.y * H + b.vy * this.bgTime) % H + H) % H;
        if (g.theme === 'frost') {
          // sin(π·t/gl): period 2·gl = 4-10 s — the exact probed model
          // (the R40 first draft used sin(t/gl), period 2π·gl ≈ 13-31 s).
          const glint = 0.25 + 0.75 * Math.pow(Math.max(0, Math.sin(Math.PI * this.bgTime / b.gl + b.ph)), 6);
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = withAlpha(beat.color, b.a * glint * vis);
          // R41: wider streak (1.5/2.4 bs) — at 1/1.4 the glint line sat
          // under the beat floor on the phone (probe ΔL 10.7 needs it).
          ctx.lineWidth = Math.max(1.5, 2.4 * bs);
          ctx.beginPath(); ctx.moveTo(px, py);
          ctx.lineTo(px - b.vx * 0.15, py - b.vy * 0.15); ctx.stroke();
        } else if (g.theme === 'inkwell') {
          const br = 0.6 + 0.4 * Math.sin(this.bgTime * b.bf * TAU + b.bph);
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = withAlpha(beat.color, b.a * br * vis);
          ctx.lineWidth = Math.max(0.75, b.w * bs);
          ctx.beginPath();
          for (let j = 0; j <= 12; j++) {
            const off = (j / 12) * b.len;
            const ty = py + Math.sin(off * b.k + this.bgTime * b.wf + b.bph) * b.amp * (0.3 + 0.7 * j / 12);
            j ? ctx.lineTo(px - off, ty) : ctx.moveTo(px - off, ty);
          }
          ctx.stroke();
        } else if (g.theme === 'candy') { // a solid lollipop drifts across the cave, slowly rotating
          const R = b.r, rot = this.bgTime * b.spin;
          const ed = mixHex(beat.color, '#000000', 0.4);
          line(ctx, px, py + R * 0.9, px, py + R * 1.7, Math.max(1, 2 * bs), ed, b.a);
          fillPoly(ctx, discPts(px, py, R), beat.color, b.a);
          strokePoly(ctx, discPts(px, py, R), Math.max(0.75, 2 * bs), ed, b.a);
          strokeArc(ctx, px, py, R * 0.66, rot, rot + 4.2, Math.max(1, 1.5 * bs), '#fff4e0', b.a, false);
          strokeArc(ctx, px, py, R * 0.42, rot * 1.3 + 1, rot * 1.3 + 5.2, Math.max(1, 1.4 * bs), '#fff4e0', b.a, false);
          corePx(ctx, px - R * 0.35, py - R * 0.4, R * 0.2, '#ffffff', b.a);
        } else if (g.theme === 'starlight') { // flat stars twinkle in place; a comet crosses on a sin^4 window
          if (b.comet) {
            const gl = Math.pow(Math.max(0, Math.sin(Math.PI * this.bgTime / b.gl + b.ph)), 4);
            if (gl > 0.004) {
              const ang = Math.atan2(b.vy, b.vx);
              fillPoly(ctx, triPts([px, py],
                [px - Math.cos(ang) * b.len - Math.sin(ang) * 3, py - Math.sin(ang) * b.len + Math.cos(ang) * 3],
                [px - Math.cos(ang) * b.len + Math.sin(ang) * 3, py - Math.sin(ang) * b.len - Math.cos(ang) * 3]), beat.color, b.a * gl);
              corePx(ctx, px, py, 2.4, '#ffffff', b.a * gl);
            }
          } else {
            const tw = 0.3 + 0.7 * Math.pow(0.5 + 0.5 * Math.sin(this.bgTime * b.fl * TAU + b.ph), 2);
            fillPoly(ctx, starPts(px, py, 4, b.ro, b.ro * 0.4, b.rot), beat.color, b.a * tw);
          }
        } else if (g.theme === 'circuit') { // a data packet: solid square head + bright trail, running along the board
          line(ctx, px - Math.sign(b.vx) * b.trail, py, px, py, Math.max(1, 2 * bs), beat.color, b.a * 0.45, true);
          const sq = roundedRectPts(px, py, b.r * 2, b.r * 2, b.r * 0.5);
          fillPoly(ctx, sq, beat.color, b.a);
          strokePoly(ctx, sq, Math.max(0.75, bs), mixHex(beat.color, '#000000', 0.4), b.a);
        } else if (g.theme === 'ocean') { // a bubble: a ring + a highlight dot, wobbling up
          const wob = Math.sin(this.bgTime * b.fl * TAU + b.ph) * 2 * bs;
          const R = Math.max(b.r * bs, 1.5);
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = withAlpha(beat.color, b.a * vis);
          ctx.lineWidth = Math.max(0.75, 1.2 * bs);
          ctx.beginPath(); ctx.arc(px + wob, py, R, 0, TAU); ctx.stroke();
          corePx(ctx, px + wob - R * 0.3, py - R * 0.3, Math.max(0.5, R * 0.28), '#ffffff', b.a * 0.8);
        } else if (g.theme === 'garden') { // a petal: a flat swaying ellipse, falling
          const rot = b.rot + this.bgTime * b.spin;
          const sway = Math.sin(this.bgTime * 0.8 + b.ph) * 6 * bs;
          ctx.globalCompositeOperation = 'source-over';
          ctx.save(); ctx.translate(px + sway, py); ctx.rotate(rot);
          ctx.fillStyle = withAlpha(beat.color, b.a);
          ctx.beginPath(); ctx.ellipse(0, 0, b.r * bs, b.r * 0.55 * bs, 0, 0, TAU); ctx.fill();
          ctx.restore();
        } else if (g.theme === 'myth') { // a laurel leaf: a pointed shape, drifting
          const rot = b.rot + this.bgTime * b.spin;
          ctx.globalCompositeOperation = 'source-over';
          ctx.save(); ctx.translate(px, py); ctx.rotate(rot);
          ctx.fillStyle = withAlpha(beat.color, b.a);
          ctx.beginPath();
          ctx.moveTo(0, -b.r * bs);
          ctx.quadraticCurveTo(b.r * 0.5 * bs, 0, 0, b.r * bs);
          ctx.quadraticCurveTo(-b.r * 0.5 * bs, 0, 0, -b.r * bs);
          ctx.fill(); ctx.restore();
        } else if (g.theme === 'pantry') { // a sugar crystal: a small twinkling diamond
          const tw = 0.4 + 0.6 * Math.pow(0.5 + 0.5 * Math.sin(this.bgTime * b.fl * TAU + b.ph), 2);
          ctx.globalCompositeOperation = 'lighter';
          fillPoly(ctx, starPts(px, py, 4, b.r * bs, b.r * 0.4 * bs, this.bgTime * 0.3 + b.ph), beat.color, b.a * tw);
        } else { // ember / abyss: soft rising/sinking speck
          const fl = 0.5 + 0.5 * Math.sin(this.bgTime * b.fl * TAU + b.ph);
          this.glow(px, py, Math.max(b.r * bs, 1.5), beat.color, b.a * (0.4 + 0.6 * fl) * vis);
        }
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    // Edge vignette, tinted by the world (R41): the pocket of light sits on
    // top of the base, so the edges fall toward the world's own dark, not
    // neutral black (probe base-edge L* 3-12 per world).
    grad = ctx.createRadialGradient(cx, cy, Math.min(W, H) * 0.3, cx, cy, Math.max(W, H) * 0.75);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, withAlpha(env.vign || '#000000', 0.55));
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  }

  drawPlayer(p, sx, sy, streakMult, glowFrac = 1, dimT = 0, ringC = null) {
    if (p.absentT > 0) return; // Remembered: the shattered worm doesn't exist
    const ctx = this.ctx;
    const S = this.ss; // world->screen scale (declared first: the beacon ring below uses it)
    const beacon = 1 + (streakMult || 0) * 0.95; // your glow swells as the streak builds
    const gl = 0.5 + 0.5 * glowFrac;              // the halo literally IS the meter
    let ga = 0.45 + 0.55 * glowFrac;              // and it dims as the fuel runs low
    // The unlit worm RECEDES (R37: the old bright-ghost read as "same or
    // lighter" on the dark bg — playtest: "it looked the same to me"). A
    // designed exception to "warm = you": while dim, you are the DARK thing
    // on screen. Dark steel, not bright ghost — the tail dissolves, the
    // head anchor stays trackable, same hue family as the HUD's dim fill.
    // Skinned palette (R39): the world's version of you. The dim recede
    // still mixes toward the same dark steel — "you are the dark thing"
    // reads in every world.
    const skp = this.skin.player || {};
    const pBody = skp.body || CFG.palette.player;
    const pCore = skp.core || CFG.palette.playerCore;
    const pHeart = skp.heart || '#fff6d8';
    const pHead = skp.head || '#ffffff';
    // R41: the dim recede blends toward the WORLD's dark (skin.dim), not a
    // shared steel — the old #43536e was BRIGHTER than the new lamp-lit
    // bases, so the dim worm glowed instead of receding. Per-world targets
    // are ≥10 L* below the local base (probe §6).
    const dim = this.skin.dim || NEON_SKIN.dim;
    const bodyC = dimT > 0.01 ? mixHex(pBody, dim.body, dimT) : pBody;
    const coreC = dimT > 0.01 ? mixHex(pCore, dim.core, dimT) : pCore;
    const heartC = dimT > 0.01 ? mixHex(pHeart, dim.heart, dimT) : pHeart;
    const headC = dimT > 0.01 ? mixHex(pHead, dim.head, dimT) : pHead;
    if (dimT > 0.01) {
      ga *= 1 - 0.55 * dimT;                                 // the halo recedes ~half
      ga *= 0.82 + 0.18 * Math.sin(this.bgTime * 13.0);      // the gutter (5× the vignette's 2.6 rad/s — one shared 2.42s period, no beating)
    }
    // shape.player (R41): the world's cut of your trail (neon shape {} → ×1)
    const pshp = (this.skin.shape || {}).player || {};
    const tailMul = (pshp.tailStretch || 1) * (pshp.tailWide || 1);
    // R42 fold (player: "the player looks like a blob of light — exactly
    // what we want to avoid"): in the object worlds the FLAT SHAPE is the
    // read. Every halo on the worm shrinks to a tight rim hugging the body
    // (segment 3.4× → 1.7× at half alpha, trail 3× → 1.4×, heart 2.2× →
    // 1.2×) and the shape is enlarged so it reaches PAST the rim — the
    // R41 diamond precedent (points must stick out of the halo), applied
    // to the whole object batch.
    const objSeg = ['gummy', 'star', 'square', 'fish', 'ladybug', 'hero', 'ant'].includes(pshp.segShape);
    for (const t of p.trail) {
      const x = sx(t.x), y = sy(t.y);
      this.glow(x, y, p.radius * (objSeg ? 1.4 : 3) * beacon * gl * tailMul, bodyC,
        Math.max(0, t.life / 0.35) * (objSeg ? 0.3 : 0.5) * ga);
    }
    const x = sx(p.x), y = sy(p.y);
    const inv = p.invuln > 0 && Math.floor(performance.now() / 60) % 2 === 0;
    // R42 fold: in the object worlds the invuln blink must BE a blink. At
    // 0.4 alpha the flat gold shape washes out into a cream glow dot (the
    // rim frames proved it) — the off-phase drops to ~0 so the player reads
    // as blinking solid, never as a permanent washed glow.
    const bodyA = inv ? (objSeg ? 0.1 : 0.4) : 1;

    // beacon aura — a slow-pulsing ring that blooms with the streak.
    // Suppressed while the glow is failing: two stacked rings read as one system.
    if (streakMult > 0.05 && glowFrac > 0.4) {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 220);
      const rr = (p.radius * (2.4 + beacon) + pulse * 8 * streakMult) * S;
      ctx.globalCompositeOperation = 'lighter';
      // Build identity (1.1): the ring is tinted toward the dominant mutation
      // stack (pre-mixed hex from the card table); no build = classic gold.
      ctx.strokeStyle = withAlpha(ringC || '#ffe9a8', (0.22 + 0.5 * streakMult) * (0.6 + 0.4 * pulse));
      ctx.lineWidth = Math.max(1, (2 + 3 * streakMult) * S);
      ctx.beginPath(); ctx.arc(x, y, rr, 0, TAU); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    }

    const fx = Math.cos(p.facing), fy = Math.sin(p.facing);
    const seg = [[0, 1.0], [9 * S, 0.72], [17 * S, 0.5]]; // head + two trailing segments
    for (let i = seg.length - 1; i >= 0; i--) {
      const [off, sc] = seg[i];
      const bx = x - fx * off, by = y - fy * off;
      const r = p.radius * sc;
      this.glow(bx, by, r * (objSeg ? 1.7 : 3.4) * beacon * gl, bodyC,
        Math.min(1, bodyA * (0.9 - i * 0.16) + streakMult * 0.25) * (objSeg ? 0.5 : 1) * ga);
      ctx.globalAlpha = bodyA;
      // shape.player.segShape (R41): frost's worm is CRYSTALLINE — diamond
      // segments instead of round ones (neon default: circles). Enlarged
      // (R41 FE): at 1/3 scale 0.95r read as the same white glow — the
      // points must stick out past the halo to say "diamond" in 5 seconds.
      if (pshp.segShape === 'diamond') this.star(bx, by, 4, r * 1.5, r * 0.8, this.bgTime * 0.6, i === 0 ? coreC : bodyC, bodyA);
      else if (objSeg) {
        // R42 object player shapes — THE GUMMY / THE COMET / THE PACKET.
        // The head (i===0) wears the identity at 1.35× so its silhouette
        // reaches well past the tight 1.7× rim; the trail wears it smaller.
        const rPx = r * S * (i === 0 ? 1.35 : 1);         // CSS px
        const segC = i === 0 ? coreC : bodyC;
        const segEdge = mixHex(segC, '#000000', 0.35);
        const t = this.bgTime;
        if (pshp.segShape === 'gummy') {                  // a lit gummy disc + gloss sticker
          // R42 fold (player: the gummy read as a blob of light): the disc
          // wears the player's GOLD BODY colour (the world design's "the
          // warm things are the player (gold)"), not the cream core — a
          // cream disc on a cream halo has no contrast. The light is the
          // core INSIDE the gummy, like the packet and the comet.
          const pr = 1 + 0.06 * Math.sin(t * 6 + i * 1.1); // soft squish
          const pts = discPts(bx, by, rPx * 1.45 * pr);
          fillPoly(ctx, pts, bodyC);
          strokePoly(ctx, pts, Math.max(0.75, 1.2 * S), mixHex(bodyC, '#000000', 0.35), 0.9);
          corePx(ctx, bx, by, rPx * 0.42 * pr, segC, 0.95); // the light inside
          corePx(ctx, bx - rPx * 0.35 * pr, by - rPx * 0.4 * pr, rPx * 0.3 * pr, '#ffffff', 0.95); // gloss
        } else if (pshp.segShape === 'star') {            // a 4-point star, longest tail
          // R42 fold (FE: "the packet/comet regressed into a white glow
          // dot"): the white core shrinks — the FLAT gold shape is the read,
          // the light is an accent inside it, not the body.
          const pts = starPts(bx, by, 4, rPx * 2.1, rPx * 0.8, t * 0.8 + i * 0.5);
          fillPoly(ctx, pts, segC);
          strokePoly(ctx, pts, Math.max(0.75, 1.2 * S), segEdge, 0.9);
          if (i === 0) corePx(ctx, bx, by, rPx * 0.38, '#ffffff');
        } else if (pshp.segShape === 'fish') {           // THE FISH — a fish body + tail fin, facing
          const a = p.facing, c = Math.cos(a), s = Math.sin(a);
          const tx = bx - c * rPx * 1.1, ty = by - s * rPx * 1.1;
          const fin = triPts([tx, ty],
            [tx - c * rPx * 0.7 - s * rPx * 0.6, ty - s * rPx * 0.7 + c * rPx * 0.6],
            [tx - c * rPx * 0.7 + s * rPx * 0.6, ty - s * rPx * 0.7 - c * rPx * 0.6]);
          fillPoly(ctx, fin, bodyC, 0.95); strokePoly(ctx, fin, Math.max(0.75, 1.1 * S), mixHex(bodyC, '#000000', 0.35), 0.9);
          const body = discPts(bx, by, rPx * 1.2);
          fillPoly(ctx, body, bodyC); strokePoly(ctx, body, Math.max(0.75, 1.2 * S), mixHex(bodyC, '#000000', 0.35), 0.9);
          if (i === 0) corePx(ctx, bx + c * rPx * 0.5, by + s * rPx * 0.5, rPx * 0.35, '#ffffff');
        } else if (pshp.segShape === 'ladybug') {        // THE LADYBUG — a spotted beetle
          const a = p.facing;
          const body = discPts(bx, by, rPx * 1.35);
          fillPoly(ctx, body, bodyC); strokePoly(ctx, body, Math.max(0.75, 1.3 * S), mixHex(bodyC, '#000000', 0.4), 0.9);
          line(ctx, bx - Math.sin(a) * rPx * 1.2, by + Math.cos(a) * rPx * 1.2, bx + Math.sin(a) * rPx * 1.2, by - Math.cos(a) * rPx * 1.2, Math.max(0.7, 1.1 * S), mixHex(bodyC, '#000000', 0.4), 0.8);
          const spot = mixHex(bodyC, '#000000', 0.55);
          for (const [ox, oy] of [[-0.55, -0.45], [0.55, -0.45], [-0.6, 0.4], [0.6, 0.4]])
            corePx(ctx, bx + ox * rPx, by + oy * rPx, rPx * 0.2, spot, 0.9);
          corePx(ctx, bx + Math.cos(a) * rPx * 0.85, by + Math.sin(a) * rPx * 0.85, rPx * 0.32, segC, 0.95);
        } else if (pshp.segShape === 'hero') {           // THE HERO — a spear-bearing figure
          if (i === 0) {
            // R43 FE fold #1: the v1 (thin 1.3S spear + tiny torso + a white
            // head-core) read as "a glowy dot" at phone scale — the exact R42
            // failure for the player sprite. Now a SOLID figure the eye catches
            // before the glow: a broad cloak torso, a crested head, and a THICK
            // spear held over the shoulder. Rotated to face, like the Wardens.
            ctx.save(); ctx.translate(bx, by); ctx.rotate(p.facing);
            const edge = mixHex(bodyC, '#000000', 0.4);
            const spC = mixHex(bodyC, '#ffffff', 0.3); // the spear reads bright
            line(ctx, -rPx * 0.5, rPx * 0.75, rPx * 1.5, -rPx * 0.75, Math.max(1.2, 2.4 * S), spC, 0.95);
            fillPoly(ctx, triPts([rPx * 1.9, -rPx * 1.05], [rPx * 1.15, -rPx * 0.95], [rPx * 1.55, -rPx * 0.4]), spC, 0.95);
            const torso = triPts([-rPx * 0.62, rPx * 0.9], [rPx * 0.62, rPx * 0.9], [0, -rPx * 0.4]);
            fillPoly(ctx, torso, bodyC); strokePoly(ctx, torso, Math.max(0.75, 1.3 * S), edge, 0.95);
            const head = discPts(0, -rPx * 0.62, rPx * 0.44);
            fillPoly(ctx, head, bodyC); strokePoly(ctx, head, Math.max(0.75, 1.3 * S), edge, 0.95);
            fillPoly(ctx, triPts([0, -rPx * 1.28], [-rPx * 0.3, -rPx * 0.78], [rPx * 0.3, -rPx * 0.78]), spC, 0.95); // crest
            corePx(ctx, 0, rPx * 0.25, rPx * 0.2, '#ffffff', 0.85); // light = a chest accent
            ctx.restore();
          } else {                                        // trail: marble orbs
            const orb = discPts(bx, by, rPx * 1.1);
            fillPoly(ctx, orb, bodyC); strokePoly(ctx, orb, Math.max(0.75, 1.1 * S), mixHex(bodyC, '#000000', 0.35), 0.9);
            corePx(ctx, bx - rPx * 0.3, by - rPx * 0.3, rPx * 0.25, segC, 0.9);
          }
        } else if (pshp.segShape === 'ant') {            // THE ANT — head + thorax + abdomen
          const a = p.facing;
          const body = discPts(bx, by, rPx * 1.2);
          fillPoly(ctx, body, bodyC); strokePoly(ctx, body, Math.max(0.75, 1.2 * S), mixHex(bodyC, '#000000', 0.4), 0.9);
          if (i === 0) {
            for (const off of [-1, 1])
              line(ctx, bx + Math.cos(a) * rPx * 0.9, by + Math.sin(a) * rPx * 0.9,
                bx + Math.cos(a) * rPx * 1.7 - Math.sin(a) * off * rPx * 0.5, by + Math.sin(a) * rPx * 1.7 + Math.cos(a) * off * rPx * 0.5,
                Math.max(0.6, 1 * S), mixHex(bodyC, '#000000', 0.4), 0.8);
            corePx(ctx, bx + Math.cos(a) * rPx * 0.5, by + Math.sin(a) * rPx * 0.5, rPx * 0.32, segC, 0.95);
          } else corePx(ctx, bx - rPx * 0.3, by - rPx * 0.3, rPx * 0.22, segC, 0.85);
        } else {                                          // a gold square, crisp
          // R42 fold (FE closing: "make the circuit player actually gold"):
          // the body wears the GOLD body colour like the gummy — the head
          // was filling with the cream core and reading as a pale blob.
          // The light is the accent inside, not the body.
          // R43 fold (FE b42 carry-over 2a): the body is a touch larger
          // relative to its core (2.3→2.5) — the flat chip is the read.
          const pts = roundedRectPts(bx, by, rPx * 2.5, rPx * 2.5, rPx * 0.55, t * 0.5);
          // R43 fold (FE b42 carry-over 1b): a 1–2px dark gap shadow under
          // the packet — when the player sits on the Warden's plate the two
          // objects need a seam to stay two objects.
          fillPoly(ctx, roundedRectPts(bx, by, rPx * 2.5 + 2.5 * S, rPx * 2.5 + 2.5 * S, rPx * 0.65, t * 0.5), mixHex(bodyC, '#000000', 0.7), 0.45);
          fillPoly(ctx, pts, bodyC);
          strokePoly(ctx, pts, Math.max(0.75, 1.2 * S), mixHex(bodyC, '#000000', 0.35), 0.9);
          if (i === 0) corePx(ctx, bx, by, rPx * 0.38, '#ffffff');
        }
      }
      else this.core(bx, by, r * 0.9, i === 0 ? coreC : bodyC);
      ctx.globalAlpha = 1;
    }
    this.glow(x, y, p.radius * (objSeg ? 1.2 : 2.2) * beacon * gl, heartC, bodyA * (objSeg ? 0.5 : 1) * ga);
    ctx.globalAlpha = bodyA;
    this.core(x + fx * p.radius * 0.4 * S, y + fy * p.radius * 0.4 * S, p.radius * 0.5, headC);
    ctx.globalAlpha = 1;

    if (p.hp < p.maxHp) {
      const frac = p.hp / p.maxHp;
      ctx.strokeStyle = withAlpha('#ff2244', 0.75);
      ctx.lineWidth = Math.max(1, 3 * S);
      ctx.beginPath();
      ctx.arc(x, y, (p.radius + 8) * S, -Math.PI / 2, -Math.PI / 2 + TAU * frac);
      ctx.stroke();
    }
  }

  drawEnemy(e, x, y, sx, sy) {
    const ctx = this.ctx;
    const S = this.ss;
    const r = e.radius;
    // Skinned world palette (R39): the swarm's identity. Hazard cues stay
    // universal — the Warden's telegraph/charge/shockwave/blind lines keep
    // their red safety language (QA legibility floors); only the body art
    // wears the skin.
    const skE = this.skin.enemy || {};
    const skW = e.kind === 'warden' ? (this.skin.warden || {}) : null;
    // shape (R41): the world's shape language — parameter tables consumed
    // with ?? fallbacks; neon shape {} → every default (shipped geometry).
    const shape = this.skin.shape || {};

    // Warden telegraph: lerp red -> white-hot, spikes extend
    let color = skE[e.kind] || e.color;
    let tele = 0;
    let ph = 1; // overall alpha for the Warden body (1 = solid)
    if (e.kind === 'warden') {
      tele = e.state === 'telegraph' ? 1 : e.state === 'charge' ? 0.5 : 0;
      // A3 phase: untargetable ghost — a void flicker (it drifts, so it reads
      // as evading, not a frozen bug). Stays RED: the hue table is reserved.
      if (e.state === 'phase') ph = 0.25 + 0.15 * Math.sin(this.bgTime * 20);
    }
    if (tele > 0) color = mixHex(e.color, '#ffd7d7', tele * 0.8);
    if (e.blind) color = mixHex(color, '#1a2033', 0.55); // the dark has swallowed it

    // B42: solid-object worlds — the object IS the read (no halo). Swarm
    // mobs are fully owned by the object branch; the Warden only swaps its
    // body art (arch rings + hazard code are universal).
    if (this.skin.material === 'object' && e.kind !== 'warden') {
      // R42 fold (QA F3): the early return used to skip the hit-flash and
      // HP bar. Solid hit reaction instead of a glow blob: a scale pop on
      // the object while hitFlash is live, plus the desktop HP bar.
      // (blind dimming is already folded into `color` above)
      const pop = 1 + (e.hitFlash > 0 ? 0.15 * e.hitFlash : 0);
      this.drawObjectSwarm(e, x, y, S, color, r * S * pop);
      this.drawHpBar(e, x, y, S, color, r * S);
      return;
    }

    // R42 fold (player: "the warden looks like a blob of light"): no
    // universal 3.4× halo in object worlds — the SOLID body (white-hot at
    // telegraph) + the red arch ring + the red telegraph line carry the
    // danger read. Glow worlds keep the halo exactly as before.
    if (!(this.skin.material === 'object')) {
      this.glow(x, y, r * (e.kind === 'warden' ? 3.4 : 3.1), color, (e.blind ? 0.5 : 0.95) * ph);
    }

    switch (e.kind) {
      case 'mote': {
        const shp = shape.mote || {};
        const pulse = 1 + (shp.pulse ?? 0.1) * Math.sin(e.t * (shp.pulseSpeed ?? 5));
        if (shp.spikes) this.star(x, y, shp.spikes, r * 0.7 * pulse * (1 + shp.spikeLen), r * 0.5 * pulse, e.angle, color, 0.95);
        else this.core(x, y, r * 0.7 * pulse, color);
        this.core(x, y, r * 0.4, '#ffffff'); // the white anchor dot: universal enemy cue
        if (shp.blob) { // ink blotch: a drifting sub-dot (blotchy, not spiky)
          ctx.globalAlpha = 0.6;
          this.core(x + Math.cos(e.t * 1.3) * r * 0.5 * S, y + Math.sin(e.t * 1.3) * r * 0.5 * S, r * 0.42, color);
          ctx.globalAlpha = 1;
        }
        if (shp.tendril) { // the deep has no hard edges: a trailing tendril
          const tx0 = x - Math.cos(e.angle) * r * 1.2 * S, ty0 = y - Math.sin(e.angle) * r * 1.2 * S;
          ctx.strokeStyle = withAlpha(color, 0.6);
          ctx.lineWidth = Math.max(0.75, 1.2 * S);
          ctx.beginPath();
          ctx.moveTo(tx0, ty0);
          ctx.lineTo(tx0 - Math.cos(e.angle) * 9 * S + Math.sin(e.t * 3) * 2.5 * S,
                     ty0 - Math.sin(e.angle) * 9 * S + Math.cos(e.t * 3) * 2.5 * S);
          ctx.stroke();
        }
        // short wobble tail (length/wiggle per world)
        const tailN = shp.tailN ?? 2;
        for (let i = 1; i <= tailN; i++) {
          const tx = x - Math.cos(e.angle) * i * (shp.tailGap ?? 5) * S + Math.sin(e.t * 4 + i) * (shp.tailWig ?? 2) * S;
          const ty = y - Math.sin(e.angle) * i * (shp.tailGap ?? 5) * S + Math.cos(e.t * 4 + i) * (shp.tailWig ?? 2) * S;
          this.glow(tx, ty, 4, color, Math.max(0, 0.4 - i * 0.12));
        }
        break;
      }
      case 'dart': {
        const shp = shape.dart || {};
        const lenM = shp.dartLen ?? 1, widM = shp.dartWid ?? 1;
        ctx.save(); ctx.translate(x, y); ctx.rotate(e.angle);
        ctx.globalCompositeOperation = 'lighter'; // the body wears the world's skin
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(r * 1.3 * lenM * S, 0); ctx.lineTo(-r * 0.8 * S, r * 0.7 * widM * S); ctx.lineTo(-r * 0.8 * S, -r * 0.7 * widM * S);
        ctx.closePath(); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
        ctx.restore();
        if (shp.tipDot) this.core(x + Math.cos(e.angle) * r * 1.0 * lenM * S, y + Math.sin(e.angle) * r * 1.0 * lenM * S, r * 0.3, '#ffffff');
        if (shp.tailDot) this.core(x - Math.cos(e.angle) * r * 0.8 * S, y - Math.sin(e.angle) * r * 0.8 * S, r * 0.35, mixHex(color, '#000000', 0.4));
        break;
      }
      case 'husk': {
        const shp = shape.husk || {};
        const rot = e.t * (shp.spin ?? 0.16);
        const gap = shp.ringGap || 0;
        if (shp.spikeLen > 0) { // spiked husk (ember/inkwell: the world's spikes)
          this.star(x, y, shp.sides ?? 5, r * 1.15 * (1 + shp.spikeLen), r * 0.85, rot, color, 0.92);
        } else if (gap > 0) { // broken ring (inkwell: blotchy and broken)
          ctx.strokeStyle = withAlpha(color, 0.9);
          ctx.lineWidth = Math.max(0.75, 2.5 * S);
          ctx.beginPath(); ctx.arc(x, y, r * 1.1 * S, rot + gap, rot + TAU - gap); ctx.stroke();
        } else { // plain polygon (frost: sides 7 crystal; neon default: 6)
          ctx.strokeStyle = withAlpha(color, 0.9);
          ctx.lineWidth = Math.max(0.75, 2.5 * S);
          this.poly(x, y, r * 1.15, shp.sides ?? 6, rot); ctx.stroke();
        }
        if (shp.facets) { // crystal facet: a second, smaller ring inside (frost)
          ctx.strokeStyle = withAlpha(color, 0.55);
          ctx.lineWidth = Math.max(0.5, 1.4 * S);
          this.poly(x, y, r * 0.78, (shp.sides ?? 6) + 1, rot + 0.4); ctx.stroke();
        }
        this.core(x, y, r * 0.7, '#ffffff');
        if (shp.cracked !== false) { // cracked core (frost/abyss: no crack)
          const cc = mixHex(color, '#ffffff', 0.5);
          ctx.strokeStyle = withAlpha(cc, 0.6);
          ctx.lineWidth = Math.max(0.5, 1.5 * S);
          ctx.beginPath();
          ctx.moveTo(x - r * 1.2 * S, y - r * 0.9 * S);
          ctx.lineTo(x, y + r * 0.6 * S);
          ctx.lineTo(x + r * 1.2 * S, y - r * 0.6 * S);
          ctx.stroke();
        }
        if (shp.tendrils) { // the deep drifts: hanging tendrils (abyss)
          ctx.strokeStyle = withAlpha(color, 0.55);
          ctx.lineWidth = Math.max(0.5, 1 * S);
          for (let k = 0; k < shp.tendrils; k++) {
            const a = Math.PI / 2 + (k - (shp.tendrils - 1) / 2) * 0.45;
            const hx = x + Math.cos(a) * r * 0.9 * S, hy = y + Math.sin(a) * r * 0.9 * S;
            ctx.beginPath();
            ctx.moveTo(hx, hy);
            ctx.lineTo(hx + Math.sin(e.t * 1.5 + k) * 2 * S, hy + r * 0.9 * S + Math.cos(e.t * 1.3 + k) * 1.5 * S);
            ctx.stroke();
          }
        }
        break;
      }
      case 'spitter': {
        const shp = shape.spitter || {};
        const ready = Math.max(0, 1 - (e.fireCd - 0.4) / 0.6);
        const n = shp.sides || 4;
        if (shp.spikeLen > 0) this.star(x, y, n, r * 1.05 * (1 + shp.spikeLen), r * 0.75, e.angle, color, 0.9);
        else { // smooth body (abyss: the deep has no hard edges)
          ctx.globalAlpha = 0.9;
          this.core(x, y, r * 0.95, color);
          ctx.globalAlpha = 1;
        }
        const mx = x + Math.cos(e.angle) * r * 0.9 * S, my = y + Math.sin(e.angle) * r * 0.9 * S;
        if (shp.lure) { // a line from the body to the mouth: it HOOKS you in
          ctx.strokeStyle = withAlpha(color, 0.7);
          ctx.lineWidth = Math.max(0.5, 1 * S);
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(mx, my); ctx.stroke();
        }
        // mouth node brightens before firing (per-world glow reach)
        this.glow(mx, my, r * (0.5 + ready * 0.8 * (shp.mouthGlow ?? 1)), color, 0.5 + ready * 0.5);
        this.core(mx, my, r * 0.28 * (0.8 + ready * 0.6), '#ffffff');
        break;
      }
      case 'warden': {
        if (this.skin.material === 'object') {
          // R42: the object Warden (THE PEPPERMINT / THE PULSAR / THE
          // CORRUPT CORE, and R43's directional THE GREAT WHITE / HORNET /
          // GORGON / SPOON) — solid body art; the universal red hazard code
          // below (arch rings, telegraph line, charge, shockwave, blind
          // orbit) is untouched. ang = the facing (toward the player).
          const wAng = Math.atan2(this.game.player.y - e.y, this.game.player.x - e.x);
          this.drawObjectWarden(x, y, S, r * S, color, skW, tele, ph, wAng);
        } else {
          // slow-rotating spikes — the world's cut of the boss's silhouette
          // (neon default: 8; e.g. frost 12 thin, ember 10 long, abyss 6 stretched)
          const wshp = shape.warden || {};
          const spikes = wshp.spikes ?? 8;
          const lenMul = wshp.spikeLenMul ?? 1, widMul = wshp.spikeWidMul ?? 1;
          const spR = r * (1.25 + tele * 0.35) * lenMul * S;
          const spIn = r * 1.05 * S;
          ctx.strokeStyle = withAlpha(color, 0.9 * ph);
          ctx.lineWidth = Math.max(1, 4 * S * widMul);
          for (let i = 0; i < spikes; i++) {
            const a = e.t * 0.5 + (i / spikes) * TAU;
            ctx.beginPath();
            ctx.moveTo(x + Math.cos(a) * spIn, y + Math.sin(a) * spIn);
            ctx.lineTo(x + Math.cos(a) * spR, y + Math.sin(a) * spR);
            ctx.stroke();
          }
          ctx.globalAlpha = ph;
          this.core(x, y, r * 0.75, color);
          this.core(x, y, r * 0.28, e.blind ? '#ff9a9a' : '#ffffff'); // white-hot pupil (red when blind)
          ctx.globalAlpha = 1;
          this.glow(x, y, r * 1.2, (skW && skW.spore) || '#ff8a8a', (e.blind ? 0.2 : 0.9) * ph); // its own spore color, not the player's cream
        }
        // Archetype tells: same red silhouette, identity read from the aura.
        if (e.arch >= 2) { // A2: a dark-red ring a touch beyond the spikes (static)
          ctx.strokeStyle = withAlpha((skW && skW.ring) || '#7a1f1f', 0.85 * ph);
          ctx.lineWidth = Math.max(1, 3 * S);
          ctx.beginPath(); ctx.arc(x, y, r * 1.7 * S, 0, TAU); ctx.stroke();
        }
        if (e.arch >= 3) { // A3: that plus a slow-rotating dashed void ring
          ctx.save();
          ctx.globalAlpha = ph;
          ctx.setLineDash([Math.max(4, 7 * S), Math.max(5, 9 * S)]); // 7px dash is 2.3px at 1/3 scale — too fine to read as dashed on a phone
          ctx.lineDashOffset = -this.bgTime * 30 * S;
          ctx.strokeStyle = (skW && skW.void) || '#2a0f14';
          ctx.lineWidth = Math.max(1.5, 2.5 * S); // the dashed ring is A3's only at-a-glance tell vs A2
          ctx.beginPath(); ctx.arc(x, y, r * 2.05 * S, 0, TAU); ctx.stroke();
          ctx.restore();
        }
        // A2+ shockwave telegraph: the final-radius zone, charging as stateT winds down.
        // Gated on !e.blind: while the player is dim the blind branch owns the Warden
        // and the wave can never fire — drawing it would be a phantom that dies.
        if (e.state === 'shockwave' && !e.blind) {
          const swT = 1 - Math.max(0, e.stateT) / CFG.warden.shockwave.telegraph;
          // A faint filled disc sells "the GROUND is the zone" (the charge telegraph
          // is a line; this is an area). Floors raised over the depth-6+ green tint.
          ctx.fillStyle = withAlpha('#ff5252', (0.04 + 0.10 * swT) * ph);
          ctx.beginPath(); ctx.arc(x, y, CFG.warden.shockwave.radius * S, 0, TAU); ctx.fill();
          ctx.strokeStyle = withAlpha('#ff5252', (0.18 + 0.32 * swT) * ph);
          ctx.lineWidth = Math.max(1, 5 * S);
          ctx.beginPath(); ctx.arc(x, y, CFG.warden.shockwave.radius * S, 0, TAU); ctx.stroke();
        }
        const pp = this.game.player;
        // wind-up: a dashed line that tracks you, so the charge is dodgeable
        if (e.state === 'telegraph') {
          const a = Math.atan2(pp.y - e.y, pp.x - e.x);
          ctx.save();
          ctx.setLineDash([12 * S, 9 * S]);
          ctx.strokeStyle = withAlpha('#ff5252', 0.7);
          ctx.lineWidth = Math.max(1, 5 * S);
          ctx.beginPath();
          ctx.moveTo(x + Math.cos(a) * (r + 6) * S, y + Math.sin(a) * (r + 6) * S);
          ctx.lineTo(x + Math.cos(a) * (r + 156) * S, y + Math.sin(a) * (r + 156) * S);
          ctx.stroke();
          ctx.restore();
        }
        // charge: the full lunge path
        if (e.state === 'charge') {
          const len = CFG.warden.chargeSpeed * 0.55 * S;
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = withAlpha('#ff5252', 0.7);
          ctx.lineWidth = Math.max(1, 5 * S);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + Math.cos(e.charge) * len, y + Math.sin(e.charge) * len);
          ctx.stroke();
          ctx.globalCompositeOperation = 'source-over';
        }
        // blind: its orbit is visible (the sweep of the dark) and the last-sight
        // point — where the spore volleys fire — brightens as each shot nears.
        if (e.blind) {
          const ox = sx(e.lsx), oy = sy(e.lsy);
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = withAlpha('#ff5252', 0.35);
          ctx.lineWidth = Math.max(1, 3 * S);
          ctx.beginPath(); ctx.arc(ox, oy, 320 * S, e.sweepA - 1.0, e.sweepA); ctx.stroke(); // 320 = blind orbit radius (entities.js)
          const ph = 1 - Math.max(0, e.sweepT) / 2.5;
          ctx.strokeStyle = withAlpha('#ff8a8a', 0.15 + 0.35 * ph);
          ctx.lineWidth = Math.max(0.75, 2 * S);
          ctx.beginPath(); ctx.arc(ox, oy, (18 + 12 * ph) * S, 0, TAU); ctx.stroke();
          ctx.globalCompositeOperation = 'source-over';
        }
        break;
      }
    }

    if (e.hitFlash > 0) {
      if (this.skin.material === 'object') {
        // R42 fold: a SOLID hit ring, not a white glow blob — the object
        // worlds keep their matte language even on the impact frame.
        ctx.globalAlpha = Math.min(1, e.hitFlash * 0.9) * ph;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1, 3 * S);
        ctx.beginPath(); ctx.arc(x, y, r * 1.25 * S, 0, TAU); ctx.stroke();
        ctx.globalAlpha = 1;
      } else this.glow(x, y, r * 2.2, '#ffffff', e.hitFlash * 0.8);
    }

    this.drawHpBar(e, x, y, S, color, r * S);
  }

  // HP bar (desktop only — the 360px phone play has no room; the object
  // swarm's early return calls this too, QA F3). rS is CSS px.
  drawHpBar(e, x, y, S, color, rS) {
    if (e.hp >= e.maxHp || e.kind === 'mote' || e.kind === 'dart' || this.game.viewW < 700) return;
    const ctx = this.ctx;
    const w = rS * 2, frac = Math.max(0, e.hp / e.maxHp), bh = Math.max(2, 4 * S);
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(x - w / 2, y - rS - 12 * S, w, bh);
    ctx.fillStyle = color;
    ctx.fillRect(x - w / 2, y - rS - 12 * S, w * frac, bh);
  }

  // R42: the solid-object swarm (candy/starlight/circuit). The object IS
  // the read: flat fill + a hard edge (what makes a shape read as an
  // object, not a glow) + a flat lower-half shade + the white anchor dot
  // re-dressed as a gloss sticker (the grammar's "white core = alive" cue).
  // Probe-verbatim geometry (art-b42 spec §5.4); r is CSS px here.
  drawObjectSwarm(e, x, y, S, color, r) {
    const ctx = this.ctx;
    const t = this.bgTime;
    const edge = mixHex(color, '#000000', 0.45), light = mixHex(color, '#ffffff', 0.55);
    const ready = e.kind === 'spitter' ? Math.max(0, 1 - (e.fireCd - 0.4) / 0.6) : 0;
    const obj = ((this.skin.shape || {})[e.kind] || {}).object;
    switch (obj) {
      // ---- CANDY (the CANDY swarm) ----
      case 'gummy': { // soft gummy wobble + ear bumps
        const p = 1 + 0.08 * Math.sin(t * 5);
        for (const s of [-1, 1]) {
          const pts = discPts(x + s * r * 0.55 * p, y - r * 0.5 * p, r * 0.4 * p);
          fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.5 * S), edge);
        }
        const body = discPts(x, y, r * 0.8 * p);
        fillPoly(ctx, body, color);
        fillPoly(ctx, semiDiscPts(x, y, r * 0.8 * p), mixHex(color, '#000000', 0.4), 0.3);
        strokePoly(ctx, body, Math.max(0.75, 1.5 * S), edge);
        corePx(ctx, x - r * 0.3, y - r * 0.35, r * 0.18, '#ffffff'); // gloss sticker
        break; }
      case 'candyArrow': { // licorice dart
        const pts = roundedRectPts(x, y, r * 2.6, r * 1.0, r * 0.5, e.angle);
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.5 * S), edge);
        corePx(ctx, x + Math.cos(e.angle) * r * 1.2, y + Math.sin(e.angle) * r * 1.2, r * 0.25, '#ffffff');
        break; }
      case 'lollipop': { // disc + 3-arc swirl + stick, slowly rotating
        const rot = t * 0.22;
        line(ctx, x, y + r * 1.0, x, y + r * 1.8, Math.max(1, 2 * S), edge);
        const body = discPts(x, y, r * 1.05);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 2 * S), edge);
        strokeArc(ctx, x, y, r * 0.68, rot, rot + 4.2, Math.max(1, 1.5 * S), light, 0.9, false);
        strokeArc(ctx, x, y, r * 0.44, rot * 1.3 + 1, rot * 1.3 + 5.2, Math.max(1, 1.5 * S), light, 0.9, false);
        strokeArc(ctx, x, y, r * 0.22, rot * 1.6 + 2, rot * 1.6 + 6.0, Math.max(1, 1.2 * S), light, 0.9, false);
        corePx(ctx, x - r * 0.35, y - r * 0.4, r * 0.2, '#ffffff');
        break; }
      case 'wrap': { // wrapped candy: twist end + body + mouth (white anchor)
        const a = e.angle, bx = x - Math.cos(a) * r * 0.8, by = y - Math.sin(a) * r * 0.8;
        fillPoly(ctx, triPts([bx, by],
          [bx - Math.cos(a + 2.2) * r * 0.55, by - Math.sin(a + 2.2) * r * 0.55],
          [bx - Math.cos(a - 2.2) * r * 0.55, by - Math.sin(a - 2.2) * r * 0.55]), light, 0.9);
        const body = discPts(x, y, r * 0.85);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 2 * S), edge);
        corePx(ctx, x - r * 0.3, y - r * 0.35, r * 0.18, '#ffffff');
        corePx(ctx, x + Math.cos(a) * r * 0.6, y + Math.sin(a) * r * 0.6, r * 0.22 * (0.8 + ready * 0.6), '#ffffff');
        break; }
      // ---- STARLIGHT (the STAR swarm) ----
      case 'star5': { // a stardust mote: a flat 5-point star
        const p = 1 + 0.12 * Math.sin(t * 3); // twinkle
        const pts = starPts(x, y, 5, r * 1.0 * p, r * 0.45 * p, e.angle + t * 0.4);
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.2 * S), edge);
        corePx(ctx, x - r * 0.25, y - r * 0.3, r * 0.15, '#ffffff');
        break; }
      case 'starDart': { // a shooting dart: a thin 4-point star
        const pts = starPts(x, y, 4, r * 1.7, r * 0.4, e.angle);
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.2 * S), edge);
        corePx(ctx, x + Math.cos(e.angle) * r * 1.5, y + Math.sin(e.angle) * r * 1.5, r * 0.22, '#ffffff');
        break; }
      case 'moon': { // a cratered moon, flat-shaded
        const body = discPts(x, y, r * 1.05);
        fillPoly(ctx, body, color);
        fillPoly(ctx, semiDiscPts(x, y, r * 1.05), mixHex(color, '#000000', 0.45), 0.25);
        corePx(ctx, x + r * 0.35, y + r * 0.15, r * 0.2, edge, 0.6);
        corePx(ctx, x - r * 0.3, y - r * 0.25, r * 0.13, edge, 0.6);
        strokePoly(ctx, body, Math.max(0.75, 2 * S), edge);
        corePx(ctx, x - r * 0.4, y - r * 0.45, r * 0.16, '#ffffff');
        break; }
      case 'cometSpit': { // head + tapered tail
        const a = e.angle, hx = x + Math.cos(a) * r * 0.35, hy = y + Math.sin(a) * r * 0.35;
        const pxp = -Math.sin(a), pyp = Math.cos(a);
        fillPoly(ctx, triPts([hx + Math.cos(a) * r * 0.5, hy + Math.sin(a) * r * 0.5],
          [hx - Math.cos(a) * r * 1.5 + pxp * r * 0.55, hy - Math.sin(a) * r * 1.5 + pyp * r * 0.55],
          [hx - Math.cos(a) * r * 1.5 - pxp * r * 0.55, hy - Math.sin(a) * r * 1.5 - pyp * r * 0.55]), color, 0.85);
        const body = discPts(hx, hy, r * 0.55);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.5 * S), edge);
        corePx(ctx, hx + Math.cos(a) * r * 0.5, hy + Math.sin(a) * r * 0.5, r * 0.2 * (0.8 + ready * 0.6), '#ffffff');
        break; }
      // ---- CIRCUIT (the CHIP swarm) ----
      case 'chipS': { // a little chip: rounded square + 4 pins + lit die
        const rot = 0.35 + t * 0.2, p = 1 + 0.06 * Math.sin(t * 8); // clock pulse
        const c = Math.cos(rot), s = Math.sin(rot), half = r * 0.75 * p;
        for (const [lx, ly] of [[0, -(half + r * 0.12)], [0, half + r * 0.12], [-(half + r * 0.12), 0], [half + r * 0.12, 0]])
          fillPoly(ctx, roundedRectPts(x + lx * c - ly * s, y + lx * s + ly * c, r * 0.22, r * 0.34, r * 0.08, rot), edge);
        const body = roundedRectPts(x, y, r * 1.5 * p, r * 1.5 * p, r * 0.3, rot);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.5 * S), edge);
        fillPoly(ctx, roundedRectPts(x, y, r * 0.8 * p, r * 0.8 * p, r * 0.15, rot), light, 0.9);
        corePx(ctx, x - r * 0.3, y - r * 0.3, r * 0.14, '#ffffff');
        break; }
      case 'via': { // a via dart: pad + lead + white tip
        const a = e.angle;
        line(ctx, x - Math.cos(a) * r * 1.4, y - Math.sin(a) * r * 1.4,
          x - Math.cos(a) * r * 0.3, y - Math.sin(a) * r * 0.3, Math.max(1, 2 * S), color, 0.9);
        const hx = x + Math.cos(a) * r * 0.5, hy = y + Math.sin(a) * r * 0.5;
        const body = discPts(hx, hy, r * 0.55);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.5 * S), edge);
        corePx(ctx, hx, hy, r * 0.22, edge, 0.8); // the pad's dark hole
        corePx(ctx, x + Math.cos(a) * r * 1.3, y + Math.sin(a) * r * 1.3, r * 0.2, '#ffffff');
        break; }
      case 'chip': { // a BIG CHIP husk: rotating square + 12 pin legs + die
        const rot = t * 0.12, half = r * 1.1;
        const c = Math.cos(rot), s = Math.sin(rot);
        for (const o of [-0.5, 0, 0.5])
          for (const [lx, ly] of [[o * half * 1.1, -(half + r * 0.12)], [o * half * 1.1, half + r * 0.12],
                                  [-(half + r * 0.12), o * half * 1.1], [half + r * 0.12, o * half * 1.1]])
            fillPoly(ctx, roundedRectPts(x + lx * c - ly * s, y + lx * s + ly * c, r * 0.2, r * 0.32, r * 0.08, rot), edge);
        const body = roundedRectPts(x, y, half * 2, half * 2, r * 0.3, rot);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 2 * S), edge);
        fillPoly(ctx, roundedRectPts(x, y, r * 1.2, r * 1.2, r * 0.2, rot), light, 0.9);
        corePx(ctx, x - r * 0.45, y - r * 0.45, r * 0.18, '#ffffff');
        break; }
      case 'cap': { // a capacitor: diamond body + mouth pad
        const a = e.angle;
        const pts = roundedRectPts(x, y, r * 1.1, r * 1.1, r * 0.2, a + Math.PI / 4);
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 2 * S), edge);
        corePx(ctx, x - r * 0.3, y - r * 0.35, r * 0.15, '#ffffff');
        const mx = x + Math.cos(a) * r * 0.9, my = y + Math.sin(a) * r * 0.9;
        corePx(ctx, mx, my, r * 0.3, light);
        corePx(ctx, mx, my, r * 0.18 * (0.8 + ready * 0.6), '#ffffff');
        break; }
      // ---- OCEAN (the SARDINE school) ----
      case 'sardine': { // a small flat fish, facing its heading
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        const tx = x - c * r * 0.85, ty = y - s * r * 0.85;
        fillPoly(ctx, triPts([tx, ty],
          [tx - c * r * 0.6 - s * r * 0.5, ty - s * r * 0.6 + c * r * 0.5],
          [tx - c * r * 0.6 + s * r * 0.5, ty - s * r * 0.6 - c * r * 0.5]), color, 0.9);
        const body = discPts(x, y, r * 0.75);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.3 * S), edge);
        corePx(ctx, x + c * r * 0.35, y + s * r * 0.35, r * 0.16, '#ffffff');
        break; }
      case 'sardineDart': { // a slim fast fish, forked tail
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        const tx = x - c * r * 1.25, ty = y - s * r * 1.25;
        fillPoly(ctx, triPts([tx, ty],
          [tx - c * r * 0.7 - s * r * 0.55, ty - s * r * 0.7 + c * r * 0.55],
          [tx - c * r * 0.35 + s * r * 0.2, ty - s * r * 0.35 - c * r * 0.2]), color, 0.9);
        const body = discPts(x, y, r * 0.6);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.2 * S), edge);
        corePx(ctx, x + c * r * 0.35, y + s * r * 0.35, r * 0.16, '#ffffff');
        break; }
      case 'jelly': { // a jellyfish: a dome + 3 waving tentacles
        const body = discPts(x, y - r * 0.25, r * 0.9);
        fillPoly(ctx, body, color);
        fillPoly(ctx, semiDiscPts(x, y - r * 0.25, r * 0.9), mixHex(color, '#000000', 0.3), 0.3);
        strokePoly(ctx, body, Math.max(0.75, 1.5 * S), edge);
        for (let i = -1; i <= 1; i++) {
          const wx = x + i * r * 0.45, wy = y + r * 0.45, sw = Math.sin(t * 3 + i * 1.1) * r * 0.25;
          line(ctx, wx, wy, wx + sw, wy + r * 0.85, Math.max(0.75, 1.1 * S), color, 0.7);
        }
        corePx(ctx, x - r * 0.3, y - r * 0.45, r * 0.15, '#ffffff');
        break; }
      case 'puffer': { // a pufferfish: a spiky round body + a mouth
        const a = e.angle;
        for (let i = 0; i < 8; i++) {
          const ang = i * TAU / 8 + t * 0.3, sx0 = x + Math.cos(ang) * r * 0.85, sy0 = y + Math.sin(ang) * r * 0.85;
          line(ctx, sx0, sy0, x + Math.cos(ang) * r * 1.15, y + Math.sin(ang) * r * 1.15, Math.max(0.75, 1.2 * S), edge, 0.9);
        }
        const body = discPts(x, y, r * 0.85);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.5 * S), edge);
        corePx(ctx, x + Math.cos(a) * r * 0.6, y + Math.sin(a) * r * 0.6, r * 0.22 * (0.8 + ready * 0.6), '#ffffff');
        break; }
      // ---- GARDEN (the APHID crawl) ----
      case 'aphid': { // a small bug: an oval body + head + two legs
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        for (const off of [-1, 1])
          line(ctx, x - c * r * 0.2, y - s * r * 0.2, x - c * r * 0.2 - s * off * r * 0.5, y - s * r * 0.2 + c * off * r * 0.5, Math.max(0.6, 1 * S), edge, 0.7);
        const body = discPts(x - c * r * 0.15, y - s * r * 0.15, r * 0.6);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.2 * S), edge);
        corePx(ctx, x + c * r * 0.45, y + s * r * 0.45, r * 0.28, color);
        strokePoly(ctx, discPts(x + c * r * 0.45, y + s * r * 0.45, r * 0.28), Math.max(0.6, 1 * S), edge, 0.8);
        corePx(ctx, x + c * r * 0.5, y + s * r * 0.5, r * 0.1, '#ffffff');
        break; }
      case 'mite': { // a smaller, faster bug
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        const body = discPts(x, y, r * 0.5);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.1 * S), edge);
        fillPoly(ctx, triPts([x + c * r * 0.9, y + s * r * 0.9],
          [x - c * r * 0.5 - s * r * 0.4, y - s * r * 0.5 + c * r * 0.4],
          [x - c * r * 0.5 + s * r * 0.4, y - s * r * 0.5 - c * r * 0.4]), color, 0.8);
        corePx(ctx, x + c * r * 0.25, y + s * r * 0.25, r * 0.12, '#ffffff');
        break; }
      case 'worm': { // a caterpillar: 3 linked segments
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        for (let i = 2; i >= 0; i--) {
          const bx = x - c * i * r * 0.7 + Math.sin(t * 4 + i) * r * 0.12, by = y - s * i * r * 0.7 + Math.cos(t * 4 + i) * r * 0.12;
          const seg = discPts(bx, by, r * (0.7 - i * 0.1));
          fillPoly(ctx, seg, i === 0 ? light : color); strokePoly(ctx, seg, Math.max(0.75, 1.3 * S), edge);
        }
        corePx(ctx, x + c * r * 0.4, y + s * r * 0.4, r * 0.14, '#ffffff');
        break; }
      case 'beetle': { // a beetle: a hard shell + mandibles
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        const body = discPts(x, y, r * 0.8);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.5 * S), edge);
        line(ctx, x - c * r * 0.8, y - s * r * 0.8, x + c * r * 0.8, y + s * r * 0.8, Math.max(0.8, 1.2 * S), edge, 0.7); // elytra seam
        for (const off of [-1, 1])
          line(ctx, x + c * r * 0.75, y + s * r * 0.75, x + c * r * 1.1 - s * off * r * 0.3, y + s * r * 1.1 + c * off * r * 0.3, Math.max(0.7, 1.1 * S), edge, 0.9);
        corePx(ctx, x + c * r * 0.5, y + s * r * 0.5, r * 0.2, '#ffffff');
        break; }
      // ---- MYTH (the SHADOW harpies) ----
      case 'shadow': { // a wisp of shadow: a teardrop with a trailing tail
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        fillPoly(ctx, triPts([x - c * r * 1.3, y - s * r * 1.3],
          [x - c * r * 0.2 - s * r * 0.6, y - s * r * 0.2 + c * r * 0.6],
          [x - c * r * 0.2 + s * r * 0.6, y - s * r * 0.2 - c * r * 0.6]), color, 0.5);
        const body = discPts(x, y, r * 0.65);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.2 * S), edge);
        corePx(ctx, x + c * r * 0.3, y + s * r * 0.3, r * 0.16, '#ffffff');
        break; }
      case 'harpy': { // a winged shadow: body + two wing triangles
        const a = e.angle, c = Math.cos(a), s = Math.sin(a), flap = 0.5 + 0.5 * Math.sin(t * 9);
        for (const off of [-1, 1]) {
          const wx = x - s * off * r * 0.4, wy = y + c * off * r * 0.4;
          fillPoly(ctx, triPts([wx, wy],
            [wx - c * r * 0.9 - s * off * r * (0.5 + flap * 0.5), wy - s * r * 0.9 + c * off * r * (0.5 + flap * 0.5)],
            [wx - c * r * 0.4 + s * off * r * 0.3, wy - s * r * 0.4 - c * off * r * 0.3]), color, 0.8);
        }
        const body = discPts(x, y, r * 0.55);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.2 * S), edge);
        corePx(ctx, x + c * r * 0.3, y + s * r * 0.3, r * 0.14, '#ffffff');
        break; }
      case 'golem': { // a blocky marble golem: a square body + a square head
        const rot = 0.12 * Math.sin(t * 0.6);
        const body = roundedRectPts(x, y + r * 0.2, r * 1.3, r * 1.1, r * 0.2, rot);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.6 * S), edge);
        const head = roundedRectPts(x, y - r * 0.75, r * 0.8, r * 0.7, r * 0.15, rot);
        fillPoly(ctx, head, light); strokePoly(ctx, head, Math.max(0.75, 1.4 * S), edge);
        corePx(ctx, x - r * 0.18, y - r * 0.78, r * 0.12, '#ffffff');
        corePx(ctx, x + r * 0.18, y - r * 0.78, r * 0.12, '#ffffff');
        break; }
      case 'trident': { // a trident: a shaft + three prongs
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        line(ctx, x - c * r * 1.1, y - s * r * 1.1, x + c * r * 0.7, y + s * r * 0.7, Math.max(1, 2 * S), color, 0.9);
        for (const off of [-1, 0, 1]) {
          const px = x + c * r * 0.7 - s * off * r * 0.45, py = y + s * r * 0.7 + c * off * r * 0.45;
          line(ctx, px, py, px + c * r * 0.5, py + s * r * 0.5, Math.max(1, 2 * S), light, 0.95);
        }
        corePx(ctx, x + c * r * 1.15, y + s * r * 1.15, r * 0.18, '#ffffff');
        break; }
      // ---- PANTRY (the CRUMB swarm) ----
      case 'crumb': { // a food crumb: a small irregular chunk
        const rot = e.angle + 0.3 * Math.sin(t * 1.5);
        const pts = roundedRectPts(x, y, r * 1.2, r * 0.9, r * 0.2, rot);
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.2 * S), edge);
        corePx(ctx, x - r * 0.25, y - r * 0.2, r * 0.13, light);
        break; }
      case 'sugar': { // a sugar crystal: a small twinkling diamond
        const p = 1 + 0.15 * Math.sin(t * 6 + e.seed);
        const pts = starPts(x, y, 4, r * 0.9 * p, r * 0.4 * p, e.angle + t * 0.4);
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.1 * S), edge);
        corePx(ctx, x, y, r * 0.16, '#ffffff');
        break; }
      case 'cookie': { // a cookie: a disc + 3 chips
        const body = discPts(x, y, r * 1.0);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.6 * S), edge);
        fillPoly(ctx, semiDiscPts(x, y, r * 1.0), mixHex(color, '#000000', 0.3), 0.25);
        for (const [ox, oy] of [[-0.35, -0.2], [0.3, 0.1], [0.0, 0.42]])
          corePx(ctx, x + ox * r, y + oy * r, r * 0.18, edge, 0.85);
        corePx(ctx, x - r * 0.3, y - r * 0.4, r * 0.13, '#ffffff');
        break; }
      case 'pepper': { // a peppercorn: a small spiky ball
        for (let i = 0; i < 6; i++) {
          const ang = i * TAU / 6 + t * 0.4;
          line(ctx, x + Math.cos(ang) * r * 0.7, y + Math.sin(ang) * r * 0.7,
            x + Math.cos(ang) * r * 1.05, y + Math.sin(ang) * r * 1.05, Math.max(0.7, 1.1 * S), edge, 0.9);
        }
        const body = discPts(x, y, r * 0.75);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.3 * S), edge);
        corePx(ctx, x + Math.cos(e.angle) * r * 0.5, y + Math.sin(e.angle) * r * 0.5, r * 0.18 * (0.8 + ready * 0.6), '#ffffff');
        break; }
    }
  }

  // R42: the three object Wardens (THE PEPPERMINT / THE PULSAR / THE
  // CORRUPT CORE). Solid body art; the universal red hazard code (arch
  // rings, telegraph line, charge, shockwave, blind orbit) is drawn by the
  // shipped case around this call. color is the pre-lerped hazard red
  // (the probe pipeline re-lerps toward #ffd7d7 here, verbatim). r CSS px.
  drawObjectWarden(x, y, S, r, color, skW, tele, ph, ang = 0) {
    const ctx = this.ctx;
    const t = this.bgTime;
    // color is the caller's PRE-lerped hazard red: drawEnemy already lerps
    // #ff5252 -> #ffd7d7 by tele*0.8 (and folds in the blind dim). The probe
    // did that lerp inside this fn instead — re-doing it here would double
    // the lerp and over-brighten the charge body past the measured +55.9.
    const bodyC = color;
    // R42 fold (player: solid, not a blob of light; FE: the identity must
    // SURVIVE the white-hot telegraph): outlines are the world's CONSTANT
    // dark ring (skW.ring), never a body-derived edge that fades to grey
    // when the body lerps to white-hot.
    const edgeC = (skW && skW.ring) || mixHex(bodyC, '#000000', 0.5);
    const light = mixHex(color, '#ffffff', 0.55);
    const obj = ((this.skin.shape || {}).warden || {}).object;
    ctx.globalAlpha = ph;
    if (obj === 'candyStriped') { // THE PEPPERMINT — a big red-and-white striped candy disc
      const R = r * 1.15, rot = t * 0.5;
      fillPoly(ctx, discPts(x, y, R), bodyC);
      // candy-white stripes edged in the CONSTANT dark berry — at idle the
      // stripes read on the red body; at white-hot the dark EDGE carries
      // them (FE finding: near-white stripes on a near-white body vanished).
      for (let i = 0; i < 5; i++) {
        const wpts = wedgePts(x, y, R * 0.18, R * 0.92, rot + i * TAU / 5, rot + i * TAU / 5 + 0.45);
        fillPoly(ctx, wpts, '#fff4f6', 0.9);
        strokePoly(ctx, wpts, Math.max(1, 1.4 * S), edgeC, 0.85);
      }
      strokePoly(ctx, discPts(x, y, R), Math.max(1, 2.5 * S), edgeC);
      corePx(ctx, x, y, r * 0.3, '#ffffff');
    } else if (obj === 'pulsar') { // THE PULSAR — a red core throwing 12 HARD light beams
      // R42 fold: the beams are FLAT two-tone rays (a constant dark void
      // edge + a bright solid core, source-over), not additive glow — a
      // solid celestial object, not a sun-blob.
      const beam = mixHex((skW && skW.spore) || '#9fb8ff', '#ffffff', 0.55);
      for (let i = 0; i < 12; i++) {
        const a = t * 0.5 + (i / 12) * TAU;
        const x0 = x + Math.cos(a) * r * 0.7, y0 = y + Math.sin(a) * r * 0.7;
        const x1 = x + Math.cos(a) * r * 2.1, y1 = y + Math.sin(a) * r * 2.1;
        line(ctx, x0, y0, x1, y1, Math.max(2, 5 * S), (skW && skW.void) || '#101226', 0.85, false);
        line(ctx, x0, y0, x1, y1, Math.max(1, 2.5 * S), beam, 0.95, false);
      }
      fillPoly(ctx, discPts(x, y, r * 0.9), bodyC);
      strokePoly(ctx, discPts(x, y, r * 0.9), Math.max(1, 2.5 * S), edgeC);
      corePx(ctx, x, y, r * 0.3, '#ffffff');
    } else if (obj === 'cpu') { // THE CORRUPT CORE — a CPU: big red square, pin legs, heat-sink cross
      const half = r * 1.0;
      // R43 fold (FE b42 carry-over 1a): a dark under-plate — a hair bigger
      // than the plate, in the world's void colour. When the player's gold
      // packet sits on the Warden, the plate↔packet pair needs this seam to
      // read as two objects, not one warm smudge.
      fillPoly(ctx, roundedRectPts(x, y, half * 2 + 5 * S, half * 2 + 5 * S, r * 0.3), (skW && skW.void) || mixHex(bodyC, '#000000', 0.6), 0.9);
      for (const o of [-0.6, -0.2, 0.2, 0.6])
        for (const [lx, ly] of [[o * half, -(half + r * 0.14)], [o * half, half + r * 0.14],
                                 [-(half + r * 0.14), o * half], [half + r * 0.14, o * half]])
          fillPoly(ctx, roundedRectPts(x + lx, y + ly, r * 0.22, r * 0.36, r * 0.06), edgeC);
      const body = roundedRectPts(x, y, half * 2, half * 2, r * 0.25);
      fillPoly(ctx, body, bodyC); strokePoly(ctx, body, Math.max(1, 3 * S), edgeC);
      fillPoly(ctx, roundedRectPts(x, y, r * 1.3, r * 0.3, r * 0.1), light, 0.9);
      fillPoly(ctx, roundedRectPts(x, y, r * 0.3, r * 1.3, r * 0.1), light, 0.9);
      corePx(ctx, x, y, r * 0.3, '#ffffff');
    } else if (obj === 'shark') { // THE GREAT WHITE — a long shark, head toward you
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      const L = r * 1.5;
      const body = [[L * 1.1, 0], [L * 0.5, r * 0.5], [-L * 0.9, r * 0.32], [-L * 1.05, 0],
                    [-L * 0.9, -r * 0.32], [L * 0.5, -r * 0.5]];
      fillPoly(ctx, body, bodyC); strokePoly(ctx, body, Math.max(1, 2.5 * S), edgeC);
      const dorsal = triPts([-L * 0.1, -r * 0.3], [L * 0.2, -r * 0.95], [L * 0.55, -r * 0.28]);
      fillPoly(ctx, dorsal, bodyC); strokePoly(ctx, dorsal, Math.max(1, 2 * S), edgeC);
      const tail = triPts([-L * 0.9, 0], [-L * 1.4, -r * 0.55], [-L * 1.4, r * 0.42]);
      fillPoly(ctx, tail, bodyC); strokePoly(ctx, tail, Math.max(1, 2 * S), edgeC);
      corePx(ctx, L * 0.7, -r * 0.16, r * 0.14, '#ffffff');
      for (let i = 0; i < 3; i++) line(ctx, L * 0.2 - i * r * 0.2, -r * 0.3, L * 0.2 - i * r * 0.2, r * 0.2, Math.max(0.8, 1.2 * S), edgeC, 0.6);
      ctx.restore();
    } else if (obj === 'hornet') { // THE HORNET — a big striped wasp, head toward you
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      const flap = 0.6 + 0.4 * Math.sin(t * 12);
      for (const off of [-1, 1]) fillPoly(ctx, roundedRectPts(-r * 0.1, off * r * 0.75 * flap, r * 0.5, r * 1.1 * flap, r * 0.2, off * 0.3), light, 0.45);
      const ab = discPts(-r * 0.7, 0, r * 0.7);
      fillPoly(ctx, ab, bodyC); strokePoly(ctx, ab, Math.max(1, 2.2 * S), edgeC);
      for (let i = 0; i < 3; i++) line(ctx, -r * 0.7 - r * 0.28 + i * r * 0.3, -r * 0.5, -r * 0.7 - r * 0.28 + i * r * 0.3, r * 0.5, Math.max(1, 2 * S), edgeC, 0.85);
      const stinger = triPts([-r * 1.3, 0], [-r * 1.65, -r * 0.14], [-r * 1.65, r * 0.14]);
      fillPoly(ctx, stinger, edgeC);
      fillPoly(ctx, discPts(0, 0, r * 0.5), bodyC); strokePoly(ctx, discPts(0, 0, r * 0.5), Math.max(1, 2 * S), edgeC);
      const hd = discPts(r * 0.55, 0, r * 0.35);
      fillPoly(ctx, hd, bodyC); strokePoly(ctx, hd, Math.max(1, 2 * S), edgeC);
      corePx(ctx, r * 0.6, -r * 0.14, r * 0.12, '#ffffff');
      for (const off of [-1, 1]) line(ctx, r * 0.6, off * r * 0.2, r * 0.95, off * r * 0.55, Math.max(0.8, 1.2 * S), edgeC, 0.8);
      ctx.restore();
    } else if (obj === 'gorgon') { // THE GORGON — a medusa head, face toward you
      // R43 FE fold #2: the v1's 9 straight radial spikes read "spiked sun /
      // sea urchin," not Medusa. Now SNAKES — S-curved gold-shifted strokes
      // that travel and wave (the HAIR is the read), a gold laurel across the
      // brow, and a distinct face. The red stays the hazard; the gold says
      // "the temple's boss."
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      const snakeC = mixHex(bodyC, '#e8c868', 0.5); // gold-shifted = hair, not spikes
      for (let i = 0; i < 11; i++) {
        const a = (Math.PI - 1.35) + i * (2.7 / 10);
        let px = Math.cos(a) * r * 0.45, py = Math.sin(a) * r * 0.45;
        for (let k = 1; k <= 3; k++) {
          const f = k / 3;
          const wob = Math.sin(t * 2.5 + i * 0.9 + f * 3.5) * r * 0.17 * f;
          const nx = Math.cos(a) * r * (0.45 + f * 1.15) - Math.sin(a) * wob;
          const ny = Math.sin(a) * r * (0.45 + f * 1.15) + Math.cos(a) * wob;
          line(ctx, px, py, nx, ny, Math.max(1, 2.0 * S), snakeC, 0.9);
          px = nx; py = ny;
        }
        corePx(ctx, px, py, r * 0.11, snakeC, 0.95); // the snake's head
      }
      const face = discPts(r * 0.15, 0, r * 0.72);
      fillPoly(ctx, face, bodyC); strokePoly(ctx, face, Math.max(1, 2.5 * S), edgeC);
      for (let i = 0; i < 5; i++) { // a gold laurel across the brow
        const la = -0.55 + i * 0.275;
        corePx(ctx, r * 0.15 + Math.cos(la) * r * 0.58, -r * 0.32 + Math.sin(la) * r * 0.16, r * 0.1, '#e8c868', 0.85);
      }
      corePx(ctx, r * 0.38, -r * 0.2, r * 0.16, '#ffffff');
      corePx(ctx, r * 0.38, r * 0.2, r * 0.16, '#ffffff');
      ctx.restore();
    } else if (obj === 'spoon') { // THE SPOON — a giant spoon, bowl toward you
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      const hdl = roundedRectPts(-r * 1.3, 0, r * 1.6, r * 0.4, r * 0.2);
      fillPoly(ctx, hdl, bodyC); strokePoly(ctx, hdl, Math.max(1, 2 * S), edgeC);
      const bowl = discPts(r * 0.9, 0, r * 0.85);
      fillPoly(ctx, bowl, bodyC); strokePoly(ctx, bowl, Math.max(1, 2.5 * S), edgeC);
      fillPoly(ctx, discPts(r * 1.05, 0, r * 0.55), light, 0.5);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  drawForeground(g, W, H, sx, sy) {
    const ctx = this.ctx;

    // level-up flash ring + white fade
    if (g.levelRing >= 0 && g.levelRing < 0.5) {
      const t = g.levelRing, S = this.ss;
      const rr = (20 + t * 800) * S;
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = `rgba(255,255,255,${(0.5 - t) * 0.6})`;
      ctx.lineWidth = Math.max(1, 3 * S);
      ctx.beginPath(); ctx.arc(sx(g.player.x), sy(g.player.y), rr, 0, TAU); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = `rgba(255,255,255,${Math.max(0, 0.3 - t) * 0.12})`;
      ctx.fillRect(0, 0, W, H);
    }

    // Flare ring: the re-light is the payoff of the dim state — an expanding
    // cream ring (cream, not white: white stays for pain and level-ups).
    if (g.flareRing >= 0 && g.flareRing < 0.3) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = `rgba(255,243,196,${(Math.max(0, 0.3 - g.flareRing) / 0.3 * 0.6).toFixed(3)})`;
      ctx.lineWidth = Math.max(1, 4 * this.ss);
      ctx.beginPath(); ctx.arc(sx(g.player.x), sy(g.player.y), (20 + (g.flareRing / 0.3) * 180) * this.ss, 0, TAU); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    }

    const frac = g.player.hp / g.player.maxHp;
    // Not while absent (R37 QA M2): the shatter leaves hp ≤ 0 for 4s, and the
    // red death-pulse is exactly the "about to die" language the shatter
    // moment ("you shatter, not die") exists to replace.
    if (g.mode === 'playing' && g.player.absentT <= 0 && frac < 0.4) {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 300);
      const a = (0.4 - frac) * (0.4 + 0.6 * pulse) * 0.9;
      const grad = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.7);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, `rgba(255,34,68,${a})`);
      ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    }

    if (g.flashA > 0.001) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = withAlpha(g.flashColor, Math.min(0.5, g.flashA));
      ctx.fillRect(0, 0, W, H);
    }
  }
}

// Exported for the headless completeness gate (smoke Case N): the art
// tables must be importable in Node (no browser globals at import time).
export { SKINS, NEON_SKIN, BEATS };
