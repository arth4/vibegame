// render.js — canvas renderer. Browser-only. Reads the Game's state and draws
// it with an additive "light in the dark" look. Visual identity per
// docs/art-direction.md: warm = you, cool = danger, white = pain.

import { TAU, rand, clamp } from './util.js';
import { CFG } from './config.js';
import { placeName } from './flavor.js';

// --- color helpers ---------------------------------------------------------
function hexToRgb(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
// Perceived luminance (0-255) from a hex colour — for light/dark contrast
// calls (e.g. the friend's face ink on a dark body).
function luminance(hex) {
  const [r, g, b] = hexToRgb(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}
function withAlpha(color, a) {
  // b59.160 (the REAL root of the "bomb ring changes colour with distant
  // enemy attacks" report): an invalid `a` (NaN — the bomb's un-initialised
  // `phase` blinked it for two years) produced "rgba(…,NaN)", which the
  // canvas SILENTLY REFUSES — the style assignment never happens and the
  // stroke wears the LAST strokeStyle left on the canvas by whatever drew
  // before (a white flash line, a red charge line — colour travels through
  // ctx state, not space). Only NaN/Infinity is un-representable: finite
  // out-of-range values keep their old behaviour (the CSS parser clamps
  // them), so this guard changes nothing except the poison case.
  if (!Number.isFinite(a)) a = 0;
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
    // R46: on the bright paper the indigo wisps go DEEPER (a light indigo
    // sat on the cream); ink threads stirred in the page.
    n: 7, color: '#4a44a0',
    make: (r) => ({ x: r(0, 1), y: 0.12 + r(0, 1) * 0.76, vx: 3 + r(0, 1) * 4, vy: 0,
      len: 60 + r(0, 1) * 70, amp: 6 + r(0, 1) * 8, k: 0.025 + r(0, 1) * 0.025,
      wf: 0.5 + r(0, 1) * 0.5, w: 1.3, a: 0.09 + r(0, 1) * 0.05, bf: 0.08 + r(0, 1) * 0.1, bph: r(0, 1) * TAU }),
  },
  // R42 object beats — a THING moving through the place (solid form, no
  // halo): the candy cave gets lollipops, the sky gets twinkles + a rare
  // comet, the board gets data packets.
  // b59.36 (player, device, candy playtest): the drifting lollipop beat is
  // GONE — "remove the floating lollypop foreground layer." Candy's
  // signature beat now sits in the ground itself (gumdrops + the sprinkles
  // whisper at 0.25). Like neon, the cave's identity is the floor.
  starlight: {   // flat stars twinkle in place; a comet crosses on a sin^4 window
    n: 26, color: '#dfe8ff',
    make: (r) => (r(0, 1) < 0.09
      ? { x: r(0, 1), y: r(0, 1), vx: 150, vy: 85, gl: 9 + r(0, 1) * 6, ph: r(0, 1) * TAU,
           len: 70 + r(0, 1) * 30, a: 0.75, comet: 1 }
      : { x: r(0, 1), y: r(0, 1), vx: 0, vy: 0, ro: 1.4 + r(0, 1) * 1.3, rot: r(0, 1) * TAU,
           a: 0.5 + r(0, 1) * 0.4, fl: 0.05 + r(0, 1) * 0.1, ph: r(0, 1) * TAU }),
  },
  circuit: {   // a data packet: solid square head + bright trail, along the board
    // b59.28 (device): "the light blue moving background elements are very
    // distracting and they look like they could be enemies" — the bright
    // cyan squares ran at 60-110 px/s (the campaign's fastest, brightest
    // background element) in the enemy channel (the chip swarm is bright
    // blue, square-headed). Now the board's own DIM GREEN signal: half the
    // speed, half the brightness, smaller heads and shorter trails, on the
    // world's own solder-mask green (50-100° off the enemy blues) — the
    // board is alive, but the board is not the enemy.
    n: 5, color: '#4d9c86',
    make: (r) => ({ x: r(0, 1), y: 0.08 + r(0, 1) * 0.84, vx: (r(0, 1) < 0.5 ? 1 : -1) * (26 + r(0, 1) * 26), vy: 0,
      r: 2 + r(0, 1) * 1, trail: 12 + r(0, 1) * 8, a: 0.28 + r(0, 1) * 0.14 }),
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
  // R44 beats — numbers: chalk dust settling; desert: tumbleweeds rolling;
  // microbe: spores drifting; space: solar-wind streaks.
  numbers: {   // chalk dust drifting down off the board, slow settle
    n: 22, color: '#d8e8d8',
    // b44 QA M1: the beat is a SOLID chalk tick now (no halo) and the board
    // is dark slate, so the dust carries real alpha to stay visible.
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: r(0, 1) * 8 - 4, vy: 5 + r(0, 1) * 7,
      r: 1.2 + r(0, 1) * 1.6, a: 0.18 + r(0, 1) * 0.14, fl: 0.3 + r(0, 1) * 0.5, ph: r(0, 1) * TAU }),
  },
  desert: {   // tumbleweeds rolling across the dunes (the desert's signature)
    n: 3, color: '#c8a878',
    make: (r) => ({ x: r(0, 1), y: 0.15 + r(0, 1) * 0.7, vx: (r(0, 1) < 0.5 ? 1 : -1) * (50 + r(0, 1) * 40), vy: 0,
      r: 10 + r(0, 1) * 8, a: 0.5 + r(0, 1) * 0.3, ph: r(0, 1) * TAU }),
  },
  microbe: {   // spores drifting through the agar, slow swirl
    n: 20, color: '#d0e8b0',
    // b44 QA M1: a solid spore dot now (the object worlds carry no beat
    // halos); alpha bumped so the dots still read on the dark agar.
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: r(0, 1) * 6 - 3, vy: r(0, 1) * 6 - 3,
      r: 1.2 + r(0, 1) * 1.8, a: 0.16 + r(0, 1) * 0.16, fl: 0.4 + r(0, 1) * 0.6, ph: r(0, 1) * TAU }),
  },
  space: {   // solar-wind streaks flowing across the belt
    n: 16, color: '#a8b8e8',
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: 30 + r(0, 1) * 40, vy: (r(0, 1) * 8 - 4) * 0.3,
      r: 2 + r(0, 1) * 2, a: 0.06 + r(0, 1) * 0.06, len: 20 + r(0, 1) * 25, fl: 0.3 + r(0, 1) * 0.5, ph: r(0, 1) * TAU }),
  },
  // b45 beats — storm: rain + a rare lightning bolt (bolt:1, a sin^4 window
  // like the starlight comet); swamp: drifting fireflies (the campaign's
  // only GLOW beat — it justifies the hybrid form); crystal: drifting
  // glints; mecha: falling weld sparks.
  storm: {   // steep short rain streaks; ~10% of seeds are lightning
    n: 28, color: '#c8e0e8',
    make: (r) => (r(0, 1) < 0.10
      ? { x: r(0, 1), y: r(0, 1), vx: 0, vy: 0, gl: 5 + r(0, 1) * 5, ph: r(0, 1) * TAU, a: 0.85, bolt: 1 }
      : { x: r(0, 1), y: r(0, 1), vx: 15 + r(0, 1) * 12, vy: 210 + r(0, 1) * 90,
          len: 14 + r(0, 1) * 12, a: 0.10 + r(0, 1) * 0.06, ph: r(0, 1) * TAU }),
  },
  swamp: {   // fireflies: meandering glow specks, slow flicker
    n: 20, color: '#d8f090',
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: r(0, 1) * 6 - 3, vy: r(0, 1) * 6 - 3,
      r: 1.6 + r(0, 1) * 1.4, a: 0.5 + r(0, 1) * 0.4, fl: 0.25 + r(0, 1) * 0.3, ph: r(0, 1) * TAU,
      sw: 6 + r(0, 1) * 8, sf: 0.3 + r(0, 1) * 0.4 }),
  },
  crystal: {   // glints: drifting 4-point sparkles
    n: 18, color: '#e8d0ff',
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: r(0, 1) * 4 - 2, vy: r(0, 1) * 4 - 2,
      ro: 2.2 + r(0, 1) * 2.4, rot: r(0, 1) * TAU, a: 0.5 + r(0, 1) * 0.4, fl: 0.4 + r(0, 1) * 0.5, ph: r(0, 1) * TAU }),
  },
  mecha: {   // sparks: falling weld sparks, fast flicker
    n: 14, color: '#ffcf70',
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: r(0, 1) * 16 - 8, vy: 45 + r(0, 1) * 40,
      len: 5 + r(0, 1) * 6, a: 0.7 + r(0, 1) * 0.3, fl: 0.5 + r(0, 1) * 0.6, ph: r(0, 1) * TAU }),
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
// Hazard cues stay universal (the Warden's telegraph/charge/shockwave
// lines keep their red safety language — QA-verified legibility floors);
// only the body art wears the skin.
// The Neon Cave (reference) skin: enemy/mote/player geometry = every
// default = byte-identical to the shipped neon rendering; `shape` now
// carries only the Warden swap (R48: the NEON RING → THE EYE — the player
// read the open tube as "a big letter C with two blue balls").
// (R48: the per-skin dim recede palettes are gone with the dim state.)
const NEON_SKIN = {
  // R46 AC fold: the default spiked orb read "a white sun" (one of the two
  // Warden sun-skins in the campaign). Now THE NEON RING — the cave's own
  // material as the boss: a tube bent into a ring, open ends, electrode
  // caps in the cave's blue, a flickering power core.
  warden: { spore: '#8fb4ff', ring: '#0a0c18', void: '#05060e' },
  mote: '#a5ec82',
  relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
  // R58.9 AC rework #3: the row was "blue dot, pink dot, green triangle,
  // purple hexagon-with-a-pupil" — zero referents in a world made of
  // tubes, and the hexagon read as a baby Warden. Now the row speaks
  // BROKEN NEON, the Warden's own language: a bent tube, a zig-zag
  // filament, a cracked ring (no pupil), a spiked node with a hot mouth.
  shape: {
    warden: { object: 'neonRing' },
    mote: { tube: true, pulse: 0.2, noCore: true, tailN: 3, tailGap: 6, tailWig: 3 },
    dart: { zig: true },
    husk: { ringGap: 0.5, spin: 0.3, noCore: true, cracked: true },
    spitter: { sides: 5, spikeLen: 0.5, mouthGlow: 1.3 },
    // R59.17 (device, 3rd call — the clarification): "I didn't want a bigger
    // halo or light, I wanted the actual mote bigger." The mote is the SOLID
    // core, not the halo. So neon gets a big coreFrac (the dot is a large
    // fraction of the mote's real radius) and NO halo boost — the light stays
    // at baseline. R59.16's haloMul 1.5 is reverted.
    pickup: { coreFrac: 1.1 },
  },
};
const SKINS = {
  ember: {
    player: { body: '#ff7a2f', core: '#ffd166', heart: '#fff3d6', head: '#fff8e7' },
    // R41 FE: crimson (hue ~352) — the old amber enemies (hue ~20) sat ON
    // the field's own orange and "what is hunting me" went soft. A ~130°
    // hue break off the field keeps the red hazard language while the
    // Warden (hue 0, size, telegraph) stays the loudest thing in the cave.
    // R58.9 AC rework #4: the row was monochrome red (the Warden's own
    // channel) — threat read by size alone. Three separable channels now,
    // each a real referent: a WHITE-HOT spark (mote), the crimson dart +
    // spitter (the fast ones keep the hazard hue), an ASH-GREY husk
    // (the heavy cinder).
    enemy: { mote: '#ffe9d2', dart: '#ff4457', husk: '#948474', spitter: '#ff7080' }, // b59.28 (AC roster nit): husk #a89a8c flirted with pickup brightness — a step darker + warmer (cracked rock, not a dot)
    enemyGlow: 0.6, // R56 device fold: tighten the swarm bloom so the ANGULAR form reads (was a glowy-blob at 3.1×)
    // R40 Art fix: the R39 ring (hue 20°, L255 9.9) measured ΔL −1.3 vs the
    // Warden's own red glow — a band with no edge. Mineral-vein teal keeps
    // the dark-ring tell (ΔL −50 below the body) with a 158° hue break.
    warden: { spore: '#ff8a4a', ring: '#2f5a4a', void: '#12241d' },
    proj: '#ffcf6e',
    // R41: brightened warm-gold — the pickup rides the warm "want" channel
    // in every world (cool pickups in cool worlds blended into the swarm).
    // R41 FE: pushed toward WHITE — the warm gold still blended into the
    // orange field; "cooler white" keeps the want channel, breaks the hue.
    // b59.28 (device): "the enemies and pickups are both glowy orange
    // blobs so it's hard to discriminate" — the warm-white pickup (#fff4d6)
    // had COLLIDED with the warm-white enemy spark (#ffe9d2): same hue,
    // same glow, overlapping sizes. In a world where the whole field is
    // warm, the pickup must break to COOL (the R54 mecha ruling, the same
    // problem class: "what to avoid, what to pick up" — the foundry's
    // safety colour, cold = safe = take). Ember already speaks the
    // mineral-vein language (the Warden's dark-teal ring, R40): the pickup
    // is the BRIGHT vein — a cold mineral in the hot cave. Same #a8e8e0
    // as mecha so "cool dot = take" is one campaign grammar.
    mote: '#a8e8e0',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    // R41 shape language: ANGLULAR AND WARM — spiked everything, long tails.
    shape: {
      mote: { spikes: 4, spikeLen: 0.6, pulse: 0.12, tailN: 3, tailGap: 6, tailWig: 3 }, // R59.21 (true-min probe): the white-hot spark keeps its flicker (0.12) and grows its spikes (0.5 → 0.6) — the floor holds at the pulse's MINIMUM, not its midpoint
      dart: { dartLen: 1.35, dartWid: 1.0 },   // R59.21 (N.2 perceived floor): 0.85 → 1.0 — the ember dart's girth clears half the spark's body
      husk: { sides: 5, spikeLen: 0.45, spin: 0.16, cracked: true, facets: 0 },
      spitter: { sides: 5, spikeLen: 0.5, mouthGlow: 1.3 },
      warden: { spikes: 10, spikeLenMul: 1.35, spikeWidMul: 0.8, molten: 1 }, // b59.28 (AC): the body carries the act's own texture — cracked molten rock, not a red star (kills the starlight-redGiant cousinhood at the Warden level)
      // b49: the shapeless gold worm read as the same anonymous dot as neon
      // (the weakest-tier pair). Now THE SPARK — an angular molten chunk with
      // a white-hot heart, distinct from neon's smooth worm by form.
      player: { segShape: 'spark', tailStretch: 1.35 },
      proj: { stretchMul: 1.25 },
      // b59.28 (device): coreFrac 0.35 → 1.2 — the pickup was a pure halo
      // (a 0.6 CSS px core under a soft glow: a blob). A solid cool dot is
      // the "take" read; the spark's white-hot flicker stays the enemy's.
      pickup: { haloMul: 1.1, coreFrac: 1.2 },
    },
  },
  // In every world the only warm light is the player (+ universal red
  // Warden) — "warm = you" survives the campaign.
  frost: {
    player: { body: '#ffc94d', core: '#fff0b3', heart: '#fff7e0', head: '#fffdf4' },
    enemy: { mote: '#6fd2ff', dart: '#8fffe8', husk: '#96a4ff', spitter: '#c07fff' },
    enemyGlow: 0.6, // R56 device fold: tighten the swarm bloom so the CRYSTALLINE form reads (was a glowy-blob at 3.1×)
    warden: { spore: '#9fd8ff', ring: '#31587e', void: '#101f30' },
    proj: '#ffdf8f',
    // R41: warm gold — the only warm thing in an all-cool swarm (the R40
    // cool-blue pickup read as a fourth enemy).
    mote: '#ffe6a3',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    // R41 shape language: CRYSTALLINE — diamond segments, faceted husks,
    // a 12-spike Warden.
    shape: {
      mote: { spikes: 5, spikeLen: 0.4, pulse: 0.15, tailN: 2 },
      dart: { dartLen: 1.5, dartWid: 0.7, tipDot: 1 },
      husk: { sides: 7, spin: 0.12, cracked: false, facets: 1 },
      spitter: { sides: 6, spikeLen: 0.5, mouthGlow: 0.9 },
      // b44 rep pass (Art Critic): the 12-spike orb read "a pink sun". Now
      // THE GLACIER — a crown of jagged ice shards (object Warden; the
      // enemies keep the world's glow language).
      warden: { object: 'glacier' },
      player: { segShape: 'splinter', tailStretch: 1.1 }, // R59.16 (AC fold): the diamond borrowed the star world's silhouette — frost gets its own broken-ice form
      // b59.135 (device: "the projectiles are still far too glowy in the
      // frost level"): frost is the BRIGHT glow world — the additive
      // pale-gold bloom (3.4r @ 0.95 + a white core) summed into glare on
      // the snow. The shot takes the world's FORM instead: a solid broken
      // splinter, source-over, warm gold + a dark edge (warm = you holds).
      // The other glow-shot worlds (neon/ember/abyss) are DARK — their
      // glow reads as light in the dark, and they stay.
      proj: { stretchMul: 1.15, wideMul: 0.9, form: 'splinterShot' },
      pickup: { haloMul: 1.2 },
    },
  },
  abyss: {
    player: { body: '#ffd36a', core: '#fff3c4', heart: '#fff6d8', head: '#ffffff' },
    enemy: { mote: '#4fd2ff', dart: '#66ffd8', husk: '#7f9dff', spitter: '#a87fe8' },
    enemyGlow: 0.6, // R56 device fold: tighten the swarm bloom so the SMOOTH/tendril form reads (was a glowy-blob at 3.1×)
    warden: { spore: '#7fe8d0', ring: '#5a4a7e', void: '#2a2140' },
    proj: '#ffd98a',
    // R41: the LANTERN — warm gold in the deep (the R40 teal dot was another
    // cool thing in a cool dark).
    mote: '#ffd36a',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    // R41 shape language: SMOOTH AND DRIFTING — the deep has no hard edges
    // (spikes 0 everywhere that can go 0), tendrils, a lure, a 6-spike
    // Warden stretched long.
    shape: {
      mote: { spikes: 0, bodyR: 1.0, pulse: 0.15, pulseSpeed: 2.5, tendril: 1, nucleus: 1, noCore: true },   // R59.21 (N.2 perceived floor): the soft deep body fattens 0.7 → 1.0r and the pulse tightens (0.25 → 0.15) so its MINIMUM phase is a body, not a blink. b59.28 (AC): + a dark NUCLEUS in place of the white anchor — the condensing mote reads as a creature arriving from the deep (a body with a void centre), not a bloom that dissolves into the dark
      dart: { dartLen: 1.2, dartWid: 1.35, tipDot: 1 },   // R59.21 (N.2 perceived floor): 1.15 → 1.35 — the soft deep dart has girth (its player is a long angler body)
      // R56 device fold: the hard 8-gon read as the SAME white-core-in-a-
      // polygon as frost's crystal husk (a cross-world collision) AND broke
      // the abyss's own "the deep has no hard edges" language (its mote +
      // spitter are already 0-spike/tendril). A soft broken ring + hanging
      // tendrils is organic, and now clearly distinct from frost's sharp gem.
      husk: { ringGap: 0.7, spin: 0.08, cracked: false, tendrils: 4 },
      spitter: { sides: 0, mouthGlow: 1.6, lure: 1 },
      // b44 rep pass (Art Critic): the stretched 6-spike orb read "a spiky
      // sun — no body, no tail, no maw". Now THE LEVIATHAN — a long
      // undulating serpent (object Warden; the enemies keep the world's
      // glow language).
      warden: { object: 'leviathan' },
      // b49: the shapeless gold worm read as an anonymous glow-dot in the deep
      // (the Leviathan had a body, the player didn't). Now THE ANGLER — the
      // light is the LURE on a stalk (a warm point on a dark-ish body).
      player: { segShape: 'angler', tailStretch: 1.4 },
      proj: { stretchMul: 1.1 },
      pickup: { haloMul: 1.3 },
    },
  },
  // R46 FE gate rework — PAPER AND INK (least fun of the 20; AC 5.5).
  // The campaign's only bright world: warm cream paper, near-black ink.
  // The contrast inverts — the swarm is DARK on a light ground (maximum
  // legibility, and the R42 object directive: drops, flings, a puddle,
  // a nib — not glow blobs). The player stays the only warm light: a
  // gold core carried in an ink-dark body (THE INKWORM). THE NIB is the
  // boss — the study's eraser.
  inkwell: {
    material: 'object',
    // THE INKWORM: an ink-dark body that still owns the light — `bloom`
    // re-points the trail + segment halos at warm gold (see the player
    // glow pipeline), so the silhouette is ink and the aura is your light.
    player: { body: '#262030', bloom: '#ffd166', core: '#ffd166', heart: '#fff1c0', head: '#3a3048' },
    // near-black ink (value ~18-25), hue-neutral threat channel — the
    // cast differentiates by SHAPE, not colour (the paper is the backdrop).
    enemy: { mote: '#1c1626', dart: '#241c30', husk: '#141020', spitter: '#2c2440' },
    warden: { spore: '#e8dfc8', ring: '#16121c', void: '#e8dfc8' },
    proj: '#241c30', // ink spits — dark on paper
    // the pickup: a drop of GOLD — the warm "want" channel on paper.
    mote: '#ffdf80',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'inkDrop' },      dart: { object: 'inkFling', mass: 0.5 },
      husk: { object: 'inkPuddle' },    spitter: { object: 'nibSpit' },
      warden: { object: 'nib' },
      player: { segShape: 'inkworm', tailWide: 1.4, tailStretch: 0.9 },
      proj: { stretchMul: 1.0, wideMul: 1.3, form: 'inkShot' },
      pickup: { object: 'oilDrop' },
      portal: { object: 'inkGate' },
    },
  },
  // R42 — the SOLID-OBJECT batch (player directive: not everything is a
  // glowy blob). material:'object' routes the swarm mobs to
  // drawObjectSwarm (fill + edge + flat shade, no halo), swaps the Warden's
  // body art (drawObjectWarden — the hazard code stays universal; the
  // archetype aura rings were cut in b59.87), and takes the solid pickup
  // branch in the motes loop.
  // Design call: the PLAYER KEEPS ITS GLOW — "you are the only light in a
  // solid world" is what makes the solid places read as dark and physical.
  // Identity triad: candy = THE GUMMY (the CANDY swarm, THE PEPPERMINT);
  // starlight = THE COMET (the STAR swarm, THE PULSAR); circuit = THE
  // PACKET (the CHIP swarm, THE CORRUPT CORE).
  candy: {
    material: 'object',
    player: { body: '#ffc84d', core: '#fff0c0', heart: '#fff7e0', head: '#fffdf4' },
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
      mote: { object: 'gummy' },      dart: { object: 'candyArrow', mass: 0.5 },
      husk: { object: 'lollipop' },   spitter: { object: 'wrap' },
      warden: { object: 'candyStriped' },
      player: { segShape: 'gummy', tailStretch: 1.1, tailWide: 1.1, bold: 1.0 },   // R59.21 (N.2 perceived floor): bold 1.3 → 1.0 — the gummy was the campaign's widest player; the floor falls back to a chewy disc, not a dinner plate
      proj: { stretchMul: 1.15, wideMul: 1.1, form: 'gummyShot' },
      pickup: { object: 'wrapCandy', ring: true },  // R56 AC fold: confetti floods the pickup channel — a ring escapes it
      portal: { object: 'candyGate' },
    },
  },
  starlight: {
    material: 'object',
    player: { body: '#ffc94d', core: '#fff0b3', heart: '#fff7e0', head: '#fffdf4' },
    enemy: { mote: '#cfe4ff', dart: '#a8c8ff', husk: '#8fa8e8', spitter: '#b8ccff' },
    warden: { spore: '#9fb8ff', ring: '#252a52', void: '#101226' },
    proj: '#ffdf8f',
    mote: '#ffe6a3',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'star5' },      dart: { object: 'starDart', mass: 0.5 },
      husk: { object: 'moon' },       spitter: { object: 'cometSpit' },
      warden: { object: 'pulsar' },
      player: { segShape: 'star', tailStretch: 1.5 }, // the longest tail of the campaign
      proj: { stretchMul: 1.35, wideMul: 0.9, form: 'starShot' },
      pickup: { object: 'starPick', ring: true },  // R56 AC fold: the starfield floods the pickup channel — a ring escapes it
      portal: { object: 'starGate' },
    },
  },
  circuit: {
    material: 'object',
    player: { body: '#ffd36a', core: '#fff3c4', heart: '#fff6d8', head: '#ffffff' },
    enemy: { mote: '#7ad8ff', dart: '#8fa8ff', husk: '#b48aff', spitter: '#9fd8ff' },
    warden: { spore: '#ff8a8a', ring: '#2a3a4a', void: '#101a22' },
    proj: '#ffe9a8',
    mote: '#ffe9a8',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'chipS' },      dart: { object: 'via', mass: 0.5 },
      husk: { object: 'chip' },       spitter: { object: 'cap' },
      warden: { object: 'cpu' },
      player: { segShape: 'square', tailWide: 1.15 },
      proj: { stretchMul: 1.4, wideMul: 0.8, form: 'packetShot' },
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
    // silver/teal school against the deep blue — the cool side of a cool world;
    // warm is the player (gold fish) + pickup (pearl) + red.
    enemy: { mote: '#9fd8e8', dart: '#b8ecf5', husk: '#6fb8d8', spitter: '#7fd8c8' },
    warden: { spore: '#8fd8e8', ring: '#08242e', void: '#041014' },
    proj: '#ffe9a8',
    mote: '#fff3c4',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'sardine' },    dart: { object: 'sardineDart', mass: 0.5 },
      husk: { object: 'jelly' },      spitter: { object: 'puffer' },
      warden: { object: 'shark' },
      player: { segShape: 'fish', tailStretch: 1.3 },
      proj: { stretchMul: 1.2, wideMul: 1.0, form: 'pearlShot' },
      pickup: { object: 'pearl' },
      portal: { object: 'currentGate' },
    },
  },
  garden: {
    material: 'object',
    // THE LADYBUG — warm gold-orange body, dark spots (read as a ladybug at a
    // glance; "warm = you" holds).
    player: { body: '#ffb84d', core: '#fff0c0', heart: '#fff7e0', head: '#fffdf4' },
    // cool violet/blue bugs break the green field (the swarm never sits on the
    // meadow's own hue).
    enemy: { mote: '#c8a0ff', dart: '#a888ff', husk: '#8870e0', spitter: '#d0b0ff' },
    warden: { spore: '#ffd848', ring: '#2a2008', void: '#141004' },
    proj: '#fff0a0',
    mote: '#ffe6a3',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'aphid' },      dart: { object: 'mite', mass: 0.5 },
      husk: { object: 'worm' },       spitter: { object: 'beetle' },
      warden: { object: 'hornet' },
      player: { segShape: 'ladybug', tailStretch: 1.0, bold: 1.15 },   // R59.21 (N.2 perceived floor): bold 1.3 → 1.15 — the elytra keep the beetle read, drop a sliver of the floor
      proj: { stretchMul: 1.1, wideMul: 1.1, form: 'seedShot' },
      pickup: { object: 'berry', ring: true },  // R56 AC fold: the pollen field floods the pickup channel (same as candy's confetti) — a ring escapes it
      portal: { object: 'flowerGate' },
    },
  },
  myth: {
    material: 'object',
    player: { body: '#ffd848', core: '#fff8e0', heart: '#fffdf0', head: '#ffffff' },
    // shadow harpies — cool stone-gray/blue, sculpted silhouettes.
    enemy: { mote: '#8890b0', dart: '#a0a8d0', husk: '#707a9a', spitter: '#b0b8d8' },
    warden: { spore: '#9fe8a8', ring: '#1a2a1a', void: '#0a140a' },
    proj: '#ffe98a',
    mote: '#ffe6a3',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'shadow' },     dart: { object: 'harpy', mass: 0.5 },
      husk: { object: 'golem' },      spitter: { object: 'trident' },
      warden: { object: 'gorgon' },
      player: { segShape: 'hero', tailStretch: 1.1 },
      proj: { stretchMul: 1.2, wideMul: 1.0, form: 'arrowShot' },
      pickup: { object: 'coin' },
      portal: { object: 'columnGate' },
    },
  },
  pantry: {
    material: 'object',
    // THE ANT — warm amber, 3 body segments (head+thorax+abdomen = the worm's
    // 3 segments, a perfect fit).
    player: { body: '#d89048', core: '#ffe8c0', heart: '#fff2e0', head: '#fffdf4' },
    // b59.88 (AC #4): the light gingham floor buries the old pale blues —
    // the swarm is now a SATURATED blue (the numbers' b50 fix, same logic:
    // threat = a saturated hue against the light field, not a pale tint).
    enemy: { mote: '#3585c0', dart: '#4fb0e8', husk: '#2a6ba4', spitter: '#3d9fd8' },
    warden: { spore: '#d8e0e8', ring: '#2a3038', void: '#14181c' },
    proj: '#ffe9a8',
    // b59.88 (AC #4 re-verify): the pale cream motes sank into the cream
    // squares — the want channel is now a SATURATED gold (visible on both
    // square colours).
    mote: '#f2a51e',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'crumb' },      dart: { object: 'sugar', mass: 0.65 }, // R59.21 (true-min probe): the ink capsule IS the dart's measured body; 0.5 → 0.65 so the floor holds at the twinkle's minimum (still inside Case N's [0.45, 1] ink floor)
      husk: { object: 'cookie' },     spitter: { object: 'pepper' },
      warden: { object: 'spoon' },
      player: { segShape: 'ant', tailStretch: 1.0, bold: 1.35 },
      proj: { stretchMul: 1.1, wideMul: 1.1, form: 'cubeShot' },
      pickup: { object: 'sugarCube' },
      portal: { object: 'plateGate' },
    },
  },
  // R44 batch — the third four: numbers/desert/microbe/space.
  numbers: {
    material: 'object',
    // THE SIGMA — gold chalk on the board (warm = you; the chalk strokes are
    // flat, the object path's natural home).
    player: { body: '#ffd84d', core: '#fff2c0', heart: '#fff9e8', head: '#fffdf6' },
    // b50 player fold made the swarm a saturated chalk BLUE (the pale
    // blue-white glyphs blurred into the pale cream pickup stick).
    // b59.95 (player: "I liked when the blackboard enemy color was white
    // like chalk"): the chalk WHITE comes back — the board's own truth.
    // The four kinds keep their tell apart by chalk VALUE (the husk is
    // the dimmest scrape, the dart the purest stroke), and the want
    // channel holds on the warm gold pickup — white chalk vs gold stick.
    enemy: { mote: '#f2f6f0', dart: '#ffffff', husk: '#d9e2d8', spitter: '#e8efe6' },
    warden: { spore: '#d8e8e0', ring: '#101c18', void: '#08100c' },
    proj: '#fff0b0',
    mote: '#ffe9a0',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'digit' },      dart: { object: 'digitDart', mass: 0.5 },
      husk: { object: 'piSym' },      spitter: { object: 'percentSym' },
      warden: { object: 'infinity' },
      player: { segShape: 'sigma', tailStretch: 1.1 },
      proj: { stretchMul: 1.1, wideMul: 1.1, form: 'chalkShot' },
      pickup: { object: 'chalkStick' },
      portal: { object: 'tombGate' },
    },
  },
  desert: {
    material: 'object',
    // THE LIZARD — a gold reptile on sun-bleached sand.
    player: { body: '#ffc84d', core: '#fff0c0', heart: '#fff7e0', head: '#fffdf4' },
    // dark beetles on the light sand — the strongest threat contrast of the
    // batch (the swarm is DARK, the world is BRIGHT). b59.30 (player,
    // device): the beetles sank into the SHADOWED dune (bg0 #5f3d1c) —
    // ΔE 5.5–10.9, invisible on device in the dark ground pockets. Lifted
    // a step so every kind clears ΔE ≥ 12 from BOTH ground tones while
    // staying the dark channel against the bright sand (bg1 ΔE 17–24).
    // Case U now guards this floor analytically.
    enemy: { mote: '#7a5a34', dart: '#8a683c', husk: '#8a5c30', spitter: '#82582e' },
    warden: { spore: '#e8c890', ring: '#2a1408', void: '#180a04' },
    // b51 FE fold: the pale cream pebble read as ground debris on the
    // sun-bleached sand (your shot vanishing against your own ground — a
    // playability hole in the player's own channel). Now the lizard's own
    // saturated gold: still "yours," but Δvalue + saturation against the sand.
    // (A DARK stone was considered and rejected: dark is the enemy channel
    // in the desert — the beetles.)
    proj: '#ffab3d',
    mote: '#fff0c0',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'pepperBeetle' }, dart: { object: 'desertAnt', mass: 0.5 },
      husk: { object: 'tickBug' },      spitter: { object: 'thornBug' },
      warden: { object: 'scorpion' },
      player: { segShape: 'lizard', tailStretch: 1.2 },
      proj: { stretchMul: 1.1, wideMul: 1.1, form: 'stoneShot' },
      pickup: { object: 'cactusFruit' },
      portal: { object: 'cactusGate' },
    },
  },
  microbe: {
    material: 'object',
    // THE CILLIATE — a gold paramecium: oval body, a fringe of wiggling
    // cilia, a dark nucleus.
    player: { body: '#ffd04d', core: '#fff2c0', heart: '#fff9e8', head: '#fffdf4' },
    // pink/cream bacteria break the green agar (cool-pink on green).
    enemy: { mote: '#e8a8b0', dart: '#f0c0c8', husk: '#d090a0', spitter: '#e8c0c8' },
    // b59.24 (AC's Garden↔Microbe rhyme): the Warden leaves RED for a
    // violet phage — the dish's real apex predator. The red hazard code
    // (alarm halo / telegraph / shockwave) is universal and untouched.
    warden: { spore: '#8f5cf5', ring: '#1a0d2e', void: '#0e0619' },
    // b51 FE fold: the pale cream spore blended into the agar's pastel-dot
    // confetti (and flirted with the cream bacteria). Now the ciliate's own
    // saturated gold — the player's channel, with the player's own form
    // language (bright body, dark membrane, dark nucleus).
    proj: '#ffd04d',
    mote: '#fff0c0',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'bacillus' },    dart: { object: 'rodDart', mass: 0.7 }, // R59.21 (N.2 perceived floor): the ink capsule IS the dart's measured body; 0.5 → 0.7 so a rod has girth (still within Case N's [0.45, 1] ink floor)
      husk: { object: 'coccus' },      spitter: { object: 'vibrio' },
      warden: { object: 'phage' }, // b59.24: the spiked virus → a violet T4 phage (the red-on-green rhyme with garden)
      player: { segShape: 'ciliate', tailStretch: 1.0 },
      proj: { stretchMul: 1.1, wideMul: 1.1, form: 'cellShot' },
      pickup: { object: 'nutrientDrop' },
      portal: { object: 'colonyGate' },
    },
  },
  space: {
    material: 'object',
    // THE MOON — a small gold-cream moon with craters. (The roster had it as
    // THE COMET, but starlight already wears the comet — celestial triads
    // must stay distinct: starlight = the star, space = its moon.)
    player: { body: '#ffd860', core: '#fff4c8', heart: '#fffbe8', head: '#fffef8' },
    // grey tumbling rocks break the deep blue; the meteor spitter runs warm.
    enemy: { mote: '#a8a8b8', dart: '#b8b8c8', husk: '#888898', spitter: '#c0b8a8' },
    // b44 rep pass (Art Critic): the redGiant's pink spore body + dark
    // sunspots read "a pink cratered planet" — a star is red-ORANGE with
    // no surface features.
    warden: { spore: '#ff5a30', ring: '#200808', void: '#100404' },
    proj: '#ffe9a8',
    mote: '#fff0c0',
    relight: { color: '#fffef8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'asteroid' },    dart: { object: 'asteroidDart', mass: 0.5 },
      husk: { object: 'boulder' },     spitter: { object: 'meteor' },
      warden: { object: 'redGiant' },
      player: { segShape: 'moon', tailStretch: 1.3 },
      proj: { stretchMul: 1.1, wideMul: 1.0, form: 'shardShot' },
      pickup: { object: 'cometShard' },
      portal: { object: 'ringGate' },
    },
  },
  // b45 — the final four skins (all material 'object': solid draws, the
  // bloom fold carries the player's glow).
  // STORM — the Tempest. AC directive: NOT a fourth navy — bruised slate-
  // VIOLET at low saturation (weather, not amethyst; crystal owns the
  // saturated violet). Enemies are PALE (rain reads pale on a bruised sky).
  storm: {
    material: 'object',
    // THE WISP — a small wind vortex: 2-3 tapering arcs sweeping back from a
    // bright gold head (warm = you).
    player: { body: '#ffd84d', core: '#fff2c0', heart: '#fffbe8', head: '#fffef4' },
    // pale rain drops — the threat is the weather itself (COLD + POINTED:
    // the enemy channel. The pickup must never share this channel — R59.14.)
    enemy: { mote: '#c8e0e8', dart: '#d8ecf2', husk: '#a8c8d8', spitter: '#e0f0f8' },
    warden: { spore: '#8a92a8', ring: '#1c2030', void: '#12141c' },
    // b59.30 (player, device): the bolt sat INSIDE the enemy channel —
    // ΔE 2.6–4.6 from the pale ice rain, so your shot vanished among your
    // own threats. WARM LIGHTNING (warm = you, the wisp's gold channel):
    // ΔE ≥ 27 from every rain kind. Case U now guards this floor.
    proj: '#fff2c8',
    // R59.14 (device): "hard to tell the difference between enemies and
    // pickups — same colour and similar shape." The pickup was #e8f4f8 (the
    // palest cool blue in the file — the enemy's own colour) as a teardrop
    // (the enemy raindrop's own shape). WARM WANT (R41) + a ROUND glossy
    // drop: two axes of separation at once.
    mote: '#ffc860',
    relight: { color: '#f4feff', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'raindrop' },     dart: { object: 'rainStreak', mass: 0.7 }, // R59.14 (device): the streak is line-only — the ink capsule IS its body; 0.5 → 0.7 so the body alone clears the size floor at the new 1.1 scale
      husk: { object: 'hail' },          spitter: { object: 'cloudSpit' }, // b49: the 3rd rain-drop → a faceted HAILSTONE
      warden: { object: 'thunderbird' },
      player: { segShape: 'wisp', tailStretch: 1.2 },
      proj: { stretchMul: 1.0, wideMul: 0.8, form: 'boltShot' },
      pickup: { object: 'pearl' },      // R59.14: a round glossy drop — not a teardrop (that shape belongs to the rain)
      portal: { object: 'stormEye' },
    },
  },
  // SWAMP — the Bog. The campaign's only glow+object HYBRID: the glow
  // channel (firefly lantern, glow-pool rim, the firefly beat) is LIFE on a
  // cold muddy-brown ground; the object channel is the lily pad.
  swamp: {
    material: 'object',
    // THE FIREFLY — a small DARK beetle body with a gold-glowing tail
    // lantern + 2 wing stubs. The only player whose signature is a glow on
    // a solid body. R46 FE gate: the body value was one step too dark on
    // the muddy bog (it vanished) — lifted ~1 step; the lantern now pops
    // (see the tail-segment draw).
    // b49: the body was one step too dark — it vanished on the muddy bog
    // (the "anonymous cast"). Lifted ~2 steps to a visible warm brown.
    // R54: the lantern now casts a LIGHT POOL on the mud (the sanctioned
    // point-light exception), so the ground under the beetle is lit — the
    // body can read as a DARK beetle against its own light (one step down
    // from b49: the pool, not the body colour, is what makes it visible).
    // R56 AC fold (b56 re-shoot): the dark-body-against-pool read FAILED on
    // device-scale — the firefly was a near-invisible brown smudge (the pool
    // alone doesn't carry it). The player's R56 call ("the light affects the
    // BODY") points the other way: lift the body to a visible warm brown so
    // the lantern-lit beetle reads against the mud on its own. The body-light
    // (tail warmest) + the pool stay — now they light a body you can see.
    player: { body: '#8a6420', core: '#ffd84d', heart: '#fff4d8', head: '#7a5a20' },
    // R54 device pass: "couldn't see my projectile / what things were" — the
    // old tan midges (hue ~40, low sat) sat ON the mud-green (hue ~110) at
    // near-equal value: invisible. Now BRIGHT RUST-AMBER (hue ~30, pushed
    // value) — a ~80° hue break off the field, the desert warm-danger logic.
    enemy: { mote: '#b86f2e', dart: '#cf8536', husk: '#9c5f26', spitter: '#e89b3f' },
    // R59.21 (device: "the stork warden is hard to see against the brown
    // bog because it is also brownish" → standing Art Critic directive:
    // everything must be easy to see and discern). The heron wore the bog's
    // OWN value band (moss brown on brown mud). A real heron is PALE GRAY —
    // the maximum value break off the mud, cool off the rust-amber enemy
    // channel. The red hazard code stays on the universal ring + telegraph.
    warden: { spore: '#b9bec9', ring: '#141c18', void: '#0c100e' },
    proj: '#d8e8a0',
    mote: '#e8f4b0',
    relight: { color: '#f8ffe8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'midge' },        dart: { object: 'mosquito', mass: 0.5 },
      husk: { object: 'gnat' },          spitter: { object: 'sporeMoth' },
      warden: { object: 'heron' },
      player: { segShape: 'firefly', tailStretch: 0.9, bold: 1.3 },
      proj: { stretchMul: 1.0, wideMul: 1.0, form: 'sparkShot' },
      pickup: { object: 'glowMushroom' },
      portal: { object: 'lilyGate' },
    },
  },
  // CRYSTAL — the Geode. The campaign's only saturated-violet ground;
  // hard-edged FACETS, not glow (AC directive). Cool-teal enemies pop on
  // violet (the complementary threat channel).
  crystal: {
    material: 'object',
    // THE SHARD — an elongated gold crystal: 6-pt polygon along facing, a
    // bright facet on the leading face, a white core facet.
    player: { body: '#e0c050', core: '#fff2c0', heart: '#fffbe8', head: '#fffef4' },
    enemy: { mote: '#7fe0d0', dart: '#98ecd8', husk: '#68c8b8', spitter: '#a8f0e0' },
    // gem body stays hazard-red (the Warden grammar); the facets are the
    // identity (a brighter red for the facet tops)
    warden: { spore: '#ff7868', ring: '#300808', void: '#180404' },
    proj: '#f0d8ff',
    mote: '#f8ecff',
    relight: { color: '#fff4ff', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'prism' },        dart: { object: 'shardDart', mass: 0.65 }, // R59.21 (N.2 perceived floor): the shard's ink capsule fattens 0.5 → 0.65 (a needle with a facet, not a hairline)
      husk: { object: 'geodeChunk' },    spitter: { object: 'crystalSpit' },
      warden: { object: 'gemCore' },
      player: { segShape: 'shard', tailStretch: 1.1, bold: 1.3 },
      proj: { stretchMul: 1.15, wideMul: 0.7, form: 'sliverShot' },
      pickup: { object: 'gemSliver' },
      portal: { object: 'geodeGate' },
    },
  },
  // MECHA — the Foundry. AC directive: CHUNKY object-scale industrial,
  // steel grey + RUST (Circuit's green/gold never touched rust). The
  // campaign's only boxy Warden.
  mecha: {
    material: 'object',
    // THE GEARBOT — a small gold gear: disc + 10 teeth on a ring, a hub
    // with one bright eye dot on the facing side. The eye blinks.
    player: { body: '#d8a840', core: '#ffe8a8', heart: '#fff6e0', head: '#fffef0' },
    // R46 AC fold: the four kinds separate by shape (eye dots + gear
    // silhouettes). R54 PLAYER CALL (device): "all the enemies, projectiles
    // and background elements are the same colour — hard to know what to
    // avoid, what to pick up, what is background" — the brass cast sat in
    // the PLAYER's own gold family (gearbot #d8a840, shot #ffcf70, weld
    // sparks #ffcf70): one warm blob. The foundry's own grammar splits the
    // channels: THREAT = hot metal (furnace red-orange — a hot nut is
    // something to fear; spores inherit e.color so they follow), SHOT =
    // bright steel (a fired rivet is steel — clearly yours, off both the
    // gold body and the warm sparks), PICKUP = cool teal (the foundry's
    // safety colour — cold = safe = take), background stays neutral dark
    // steel. No "enemies must be red" rule — just three separable channels
    // in the world's own materials.
    enemy: { mote: '#d8543c', dart: '#e86844', husk: '#b84028', spitter: '#f07848' },
    warden: { spore: '#b89860', ring: '#1c1814', void: '#100e0c' },
    proj: '#e8e4dc',
    mote: '#a8e8e0',
    relight: { color: '#fff8e8', haloMul: 2.2, coreMul: 2.0, ring: true },
    shape: {
      mote: { object: 'boltNut' },      dart: { object: 'screw', mass: 0.5 },
      husk: { object: 'gearChunk' },     spitter: { object: 'weldSpit' },
      warden: { object: 'pillarMachine' },
      player: { segShape: 'gearbot', tailStretch: 0.9 },
      proj: { stretchMul: 1.1, wideMul: 0.9, form: 'rivetShot' },
      pickup: { object: 'oilDrop' },
      portal: { object: 'gearGate' },
    },
  },
};

// Ground-structure bakes (R41; math copied verbatim from the probe-verified
// reference, art-r41/probe/tiles.mjs). One-time, precomputed, tiled in
// drawBackground — b59.22: the whole stack scrolls at z = 1.0 (the solid
// floor, world speed; per frame: drawImage only).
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
  // Fractal quadrant → ping-pong-mirrored tile (S px, default 256).
  // R46 PLAYER CALL (live device test): "can't tell what the fractal is —
  // the resolution is too poor, just looks like random dots." The 256px
  // bakes were UP-scaled 1.7-3x to their draw size, turning 1px filaments
  // into blurry dot-blobs. Baking at 512/1024 makes the draw a DOWNSCALE
  // (supersampled): the filaments read as lines again. The bake cost was
  // trivial (16-19ms at 256) and neon's first draw had the most headroom
  // in the campaign, so the resolution is free.
  const fractalTile = (view, rgb, fill, amp, vstar, sigma, S = 256) => {
    const Q = S / 2;
    const q = new Float32Array(Q * Q);
    const step = view.scale / (Q - 1);
    for (let py = 0; py < Q; py++) {
      const im = view.cy + (py - (Q - 1) / 2) * step;
      // R59.16 (AC): the MEANDER — a raised-cosine horizontal wobble in
      // complex space, zero slope at py=0 and py=Q so the ping-pong mirror
      // stays C1-smooth at the tile seam AND the quadrant fold. A Julia set
      // is self-similar, so its strand motifs repeat at a sub-tile period
      // (the b44 frost-damask failure); the meander staggers the motifs
      // horizontally along each strand so no vertical interval repeats.
      // opt-in (view.wob, in bake px) — emberCrack's bake stays byte-identical.
      const wob = view.wob ? step * view.wob * (1 - Math.cos((2 * Math.PI * py) / Q)) * 0.5 : 0;
      for (let px = 0; px < Q; px++) {
        const re = view.cx + (px - (Q - 1) / 2) * step + wob;
        q[py * Q + px] = view.julia
          ? smooth(re, im, view.cx2, view.cy2, view.it) // Julia: z0=point, c fixed
          : smooth(0, 0, re, im, view.it);              // Mandelbrot: z0=0, c=point
      }
    }
    // R59.16 (AC): the STRAND FADE — a slow luminance modulation down the
    // strand (8 integer periods across the tile = torus-exact in luminance,
    // no seam jump) so the lace varies size/alpha instead of marching.
    const fade = view.fade || 0, fSeed = view.fSeed || 19;
    return canvasTile(S, rgb, (x, y) => {
      let a = alphaOf(q[Math.min(y, S - 1 - y) * Q + Math.min(x, S - 1 - x)], fill, amp, vstar, sigma);
      if (fade) a *= 1 + fade * (pnoise(0, y / (S / 8), 8, fSeed, 8) - 0.5);
      return a;
    });
  };
  // Torus-wrapped value noise (seamless in the tile).
  const hash2 = (x, y, seed) => {
    let h = (x * 374761393 + y * 668265263 + seed * 974634211) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const sm = (t) => t * t * (3 - 2 * t);
  // Torus-wrapped value noise. Each axis wraps on its OWN period: an axis is
  // seam-free only when its frequency is a multiple of its period, so
  // anisotropic fields (fx ≠ fy) must pass py explicitly (R45 seam catch:
  // one shared period left a luminance jump on the low-frequency axis).
  const pnoise = (x, y, period, seed, py) => {
    py = py || period;
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = sm(x - xi), yf = sm(y - yi);
    const g = (ix, iy) => hash2(((ix % period) + period) % period, ((iy % py) + py) % py, seed);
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
    // R47 PLAYER CALL (device): "make the fractal lines thicker" — sigma is the
    // coast band's half-width (+50% width) and amp raises the peak so the wider
    // band doesn't wash the coast back out. The first pass doubled the width
    // and it LOCKED the tile lattice (the mirrored eye repeat became a visible
    // period — tiling guardrail); wide-but-soft is the readable middle.
    // R59.16 (AC): the columnar rhythm fold — the motifs still stacked in
    // strands at near-even vertical intervals ("a staring player can lock
    // the down-the-strand repeat"). The meander (wob) staggers each
    // strand's motifs horizontally; the fade varies the lace down the
    // strand. Both torus-exact (see fractalTile).
    fracA: () => fractalTile({ cx: 0, cy: 0, scale: 2.0, cx2: -0.8, cy2: 0.156, it: 100, julia: true, wob: 6, fade: 0.25, fSeed: 19 },
      [143, 180, 255], 0.05, 0.42, 45, 7.5, 512),  // 512px bake, drawn at 440 (downscale)
    fracB: () => fractalTile({ cx: -0.745, cy: 0.16, scale: 0.20, it: 160, wob: 5, fade: 0.25, fSeed: 29 },
      [150, 168, 240], 0.06, 0.66, 55, 8.5, 1024), // 1024px bake, drawn at 760 (downscale)
    // EMBER: soft 2-octave magma braise (0.35+0.5n — the 0.25+0.75n variant
    // plate-rejected as a cloud pattern) under a web of FINE hairline cracks
    // (high escape band vstar 45: low bands read as chunky "crown" wallpaper
    // at phone scale — probed refusal).
    emberField: () => canvasTile(256, [150, 66, 26], (x, y) => {
      const u = x / 256, v = y / 256;
      return 0.35 + 0.5 * (0.6 * pnoise(u * 4, v * 4, 4, 11) + 0.4 * pnoise(u * 9, v * 9, 9, 23));
    }),
    emberCrack: () => fractalTile({ cx: 0, cy: 0, scale: 2.0, cx2: -0.8, cy2: 0.156, it: 120, julia: true },
      [255, 122, 40], 0.0, 1.0, 45, 4.0),
    // FROST: fine dendritic ice ferns. b44 follow-up (FE flag + Art Critic
    // fail: the Julia "damask" scroll tiled on a lockable motif grid — the
    // most-tiled frame in the campaign): a Julia set is self-similar, so its
    // scroll motif repeats at a SUB-tile period no tile size can fix. Now
    // REAL ferns: 5 aperiodic fractal sprigs (recursive branching strokes,
    // rng position/scale/rotation), margin-contained — frost as OBJECTS,
    // not wallpaper (also the AC's "no element asserts a form" fix for
    // frost). Bbox-skip + point-to-segment (the coral-stalk hot-path
    // recipe), 150px margin (max sprig reach ~130px).
    frostFern: () => {
      const S = 900, rng = mulberry32(37);
      const segs = [];
      const branch = (x, y, ang, len, wdt, depth) => {
        if (depth >= 3 || len < 5) return;
        const x2 = x + Math.cos(ang) * len, y2 = y + Math.sin(ang) * len;
        const dx = x2 - x, dy = y2 - y;
        segs.push({ x, y, dx, dy, L2: len * len || 1, w: wdt,
          mnx: Math.min(x, x2) - 5, mxx: Math.max(x, x2) + 5,
          mny: Math.min(y, y2) - 5, mxy: Math.max(y, y2) + 5 });
        const kids = depth === 0 ? 3 : 2;
        for (let k = 0; k < kids; k++) {
          const spread = (k - (kids - 1) / 2) * (0.55 + rng() * 0.3);
          branch(x2, y2, ang + spread + (rng() - 0.5) * 0.2,
                 len * (0.55 + rng() * 0.15), wdt * 0.62, depth + 1);
        }
      };
      // Re-shoot catch: 5 sprigs on 900px read sparse/faint (thin lines at
      // low alpha can't carry a layer) — 9 sprigs, slightly thicker roots.
      for (let i = 0; i < 9; i++)
        branch(150 + rng() * (S - 300), 150 + rng() * (S - 300), rng() * TAU,
               38 + rng() * 22, 3.0 + rng() * 1.2, 0);
      return objTile(S, (u, v, x, y) => {
        let A = 0;
        for (const s of segs) {
          if (x < s.mnx || x > s.mxx || y < s.mny || y > s.mxy) continue;
          let t = ((x - s.x) * s.dx + (y - s.y) * s.dy) / s.L2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const d = Math.hypot(x - (s.x + t * s.dx), y - (s.y + t * s.dy));
          if (d < s.w) A = Math.max(A, (1 - d / s.w) * 0.55);
        }
        return A <= 0.003 ? [0, 0, 0, 0] : [0.75, 0.88, 1.0, A];
      });
    },
    // FROST (R41 FE): three LARGE soft geode pockets per tile — non-repeating
    // anchors that break the lattice's strict grid ("wallpaper" read).
    // Huge + soft like the abyss far-lights: shapes the eye lands on, never
    // a repeatable pattern.
    geode: () => torusBlob(512, [
      { x: 0.22, y: 0.30, r: 0.40, a: 0.5 }, { x: 0.78, y: 0.72, r: 0.50, a: 0.6 },
      { x: 0.60, y: 0.12, r: 0.34, a: 0.4 },
    ], [210, 240, 255]),
    iceLattice: () => {
      // b44 re-shoot fold (FE flag + Art Critic fail): v1 was a strict 3x3
      // Voronoi grid — the damask wallpaper period was lockable. Now 11 rng
      // centres: a natural aperiodic crackle. The torus-wrapped distance
      // below is unchanged, so the seam stays exact.
      const edgeW = 2.2, rng = mulberry32(7);
      const centers = [];
      for (let i = 0; i < 11; i++) centers.push([rng(), rng()]);
      return canvasTile(512, [205, 232, 255], (x, y) => {
        const u = x / 512, v = y / 512;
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
    },
    // ABYSS: 4 huge soft far-lights per 900px tile (bioluminescence in the
    // distance — deliberately huge+soft, never pickup-shaped) + faint
    // horizontal pressure strata.
    farLights: () => torusBlob(512, [
      { x: 0.24, y: 0.30, r: 0.30, a: 0.75 }, { x: 0.74, y: 0.62, r: 0.42, a: 0.9 },
      { x: 0.52, y: 0.12, r: 0.22, a: 0.55 }, { x: 0.16, y: 0.82, r: 0.26, a: 0.6 },
    ], [90, 220, 200]),
    strata: () => canvasTile(256, [70, 160, 150], (x, y) => {
      const u = x / 256, v = y / 256;
      // b44 re-shoot fold (FE fold #1, the ship gate): v1 was sin(v*TAU*2.2)
      // + NON-periodic pnoise — 2.2 cycles per tile is a hard luminance jump
      // at the vertical seam, and the aperiodic wobble jumped at both seams.
      // The flip then alternated the sawtooth's direction, so the cells read
      // as visible brightness patches (the "clearly brighter rectangle").
      // Re-shoot catch #2: a wobble of ~1.9 rad PHASE range at tile scale
      // still leaves bright sub-regions inside the cell at fixed positions
      // (the flip mirrors them) — a 1-cell-wide bright rectangle the eye
      // locks onto. A stratum's undulation must be SMALL relative to the
      // band spacing or the cell patches return: now +/-.4 rad (a ~13px
      // lean on a 200px band) depending on u ONLY — v-free, so the band
      // runs the full cell width at one gently wandering y, and the cell
      // content is uniform. Torus-exact (integer 1u, 2u); the strata are
      // the exempt "waves/dune arcs" class.
      const w = 0.5 * Math.sin(TAU * (u + 0.3) + 0.8)
        + 0.3 * Math.sin(TAU * (2 * u + 0.9) + 2.4);
      return Math.max(0, 0.35 + 0.65 * Math.sin(TAU * 2 * v + 0.5 * w));
    }),
    // INKWELL v2 (R46 rework) — PAPER: a warm fiber mottle (3 isotropic
    // pnoise octaves — seam-exact) + 3 age stains at TORUS distance (a
    // wrapped stain is its own seam). A continuous low-contrast field:
    // noflip, and the layer alpha stays soft so the paper reads matte.
    paper: () => canvasTile(512, [122, 104, 68], (x, y) => {
      const u = x / 512, v = y / 512;
      let a = 0.35 + 0.30 * (0.55 * pnoise(u * 6, v * 6, 6, 91)
        + 0.30 * pnoise(u * 17, v * 17, 17, 97)
        + 0.15 * pnoise(u * 47, v * 47, 47, 103));
      for (const [sx, sy, sr] of [[0.30, 0.62, 0.16], [0.78, 0.30, 0.22], [0.55, 0.10, 0.13]]) {
        let du = Math.abs(u - sx); if (du > 0.5) du = 1 - du;
        let dv = Math.abs(v - sy); if (dv > 0.5) dv = 1 - dv;
        a += 0.14 * Math.exp(-(du * du + dv * dv) / (2 * sr * sr));
      }
      return Math.max(0.15, Math.min(0.85, a));
    }),
    // INKWELL v2 — INK BLOTS (the referent layer): an aperiodic field of
    // near-black splats with satellite droplets + 2 dry-brush strokes.
    // b46 re-shoot catch: at 640px the cell lattice was LOCKABLE — the
    // flip hash rolled the same flip on adjacent rows (1/4 odds, twice in
    // one frame), so the blot groups repeated on a 640px grid. Now the
    // tile is OVERSIZED: 1024 bake drawn at 1600 (> the 1440 roster
    // frame, > the 720 phone viewport) — no horizontal repeat exists in
    // any frame, and the vertical repeat is one world-travel away. Every
    // object stays inside the margin, so the (rare) vertical neighbour
    // is vflip-mirrored by the ground loop.
    inkBlots: () => {
      const S = 1024, rng = mulberry32(501), M = 110;
      const cv = document.createElement('canvas'); cv.width = cv.height = S;
      const ctx = cv.getContext('2d');
      const INK = '#16121c';
      for (let i = 0; i < 9; i++) {
        const cx = M + rng() * (S - 2 * M), cy = M + rng() * (S - 2 * M);
        const R = 45 + rng() * 85;
        const n = 8 + Math.floor(rng() * 4);
        const radii = [];
        for (let k = 0; k < n; k++) radii.push(R * (0.68 + rng() * 0.6));
        ctx.beginPath();
        for (let k = 0; k < n; k++) {
          const a2 = (k / n) * TAU;
          if (k === 0) ctx.moveTo(cx + Math.cos(a2) * radii[k], cy + Math.sin(a2) * radii[k]);
          else ctx.lineTo(cx + Math.cos(a2) * radii[k], cy + Math.sin(a2) * radii[k]);
        }
        ctx.closePath(); ctx.fillStyle = INK; ctx.fill();
        const nd = 2 + Math.floor(rng() * 3);
        for (let d = 0; d < nd; d++) {
          const da = rng() * TAU, dist = R * (1.5 + rng() * 1.8), dr = R * (0.10 + rng() * 0.22);
          const dx = cx + Math.cos(da) * dist, dy = cy + Math.sin(da) * dist;
          if (dx < M || dx > S - M || dy < M || dy > S - M) continue; // no seam crossing
          ctx.beginPath(); ctx.arc(dx, dy, dr, 0, TAU); ctx.fill();
        }
      }
      for (let b = 0; b < 2; b++) {
        const x0 = M + rng() * (S - 2 * M), y0 = M + rng() * (S - 2 * M);
        const la = rng() * TAU, len = 270 + rng() * 220;
        const x1 = x0 + Math.cos(la) * len, y1 = y0 + Math.sin(la) * len;
        if (Math.min(x0, x1) < M || Math.max(x0, x1) > S - M ||
            Math.min(y0, y1) < M || Math.max(y0, y1) > S - M) continue;
        ctx.lineCap = 'round'; ctx.strokeStyle = INK;
        ctx.lineWidth = 20 + rng() * 12;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        for (let k = 0; k < 3; k++) { // bristle dashes — the dry-brush streak
          const f0 = 0.25 + k * 0.22, f1 = f0 + 0.13;
          const ox = -Math.sin(la) * (14 + k * 6), oy = Math.cos(la) * (14 + k * 6);
          ctx.lineWidth = 5 + rng() * 3;
          ctx.beginPath();
          ctx.moveTo(x0 + (x1 - x0) * f0 + ox, y0 + (y1 - y0) * f0 + oy);
          ctx.lineTo(x0 + (x1 - x0) * f1 + ox, y0 + (y1 - y0) * f1 + oy);
          ctx.stroke();
        }
      }
      return cv;
    },
    // ================= R42 — SOLID-OBJECT WORLDS (art-b42 probe, verbatim) =
    // The object bakes bake FILL + EDGE + flat shade into the pixel — a
    // gumdrop you could lick, a star with points, a copper trace with a via
    // pad. Full-colour where the object has several colours (objTile);
    // alpha+rgb where one colour tints a structure (canvasTile).
    // CANDYLAND — gumdrops (the non-repeating anchor): 3 HUGE flat-shaded
    // pastel mounds per 512 tile, crisp rim + hard shaded base + top
    // highlight — a solid mound, not a glow.
    gumdrops: () => objTile(512, (u, v) => {
      // b44 R44 (all-theme tiling rule; coordinator re-shoot finding): the
      // fixed 3-dome motif tiled on an exact 900px lattice — the re-shoot
      // frame showed a lockable 2x2 grid (the player's "exact grid pattern"
      // failure class). Now an aperiodic field: 7 domes at rng positions
      // with a wide size range — the eye can't lock a period (the
      // starfield/coral logic), and the per-cell flips keep neighbours
      // different. Torus wrap unchanged, so domes may cross the seam.
      const rng = mulberry32(77);
      // R46 (AC b45 fold): a vertical luminance step at ~62% width in the
      // roster frame. Not a bake seam (the field is torus-continuous) — the
      // per-cell FLIP on a tile whose cells are each dominated by one or two
      // HUGE domes: the mirrored cell parks a different colour mass against
      // the seam, so the cell boundary reads as a hard line. Mint was also
      // off-palette (hue ~150 in a hue-335 world) — it read as green slime.
      // Fix: all in-palette (strawberry/cream/lilac) and a DENSER field of
      // smaller domes, so no single dome owns a cell's tone and the flip's
      // rearrangement can't produce a lockable step at the boundary.
      const cols = [
        [0.98, 0.62, 0.80],   // strawberry
        [1.00, 0.93, 0.80],   // cream (was mint — off-palette hue)
        [0.74, 0.64, 0.95],   // lilac
      ];
      const domes = [];
      for (let i = 0; i < 10; i++) {
        domes.push({
          x: rng(), y: rng(),
          r: 0.11 + rng() * 0.17,
          a: 0.62 + rng() * 0.10,
          col: cols[i % 3],
        });
      }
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
    candyFudge: () => canvasTile(256, [168, 74, 118], (x, y) => {
      const u = x / 256, v = y / 256;
      return 0.35 + 0.5 * (0.6 * pnoise(u * 4, v * 4, 4, 31) + 0.4 * pnoise(u * 9, v * 9, 9, 37));
    }),
    // CANDYLAND — sprinkles (THE fingerprint): 26 thin rounded capsules
    // ("jimmies") in FIVE pastels — the colour variety is what reads as
    // candy, not bone (all-cream probed as bone/lichen). Each: flat pastel
    // body + same-hue dark 1px edge + a tiny white shine. b59.28 (AC):
    // 34 → 26 — the field was dense enough the small enemies nearly sank
    // in it; the gummy + candyArrow still read as candy, the actors get to
    // breathe. b59.117 (device: "seam lines on the edges of the tiles
    // creating grid lines"): the old margin-contained bake left an EMPTY
    // 10px frame at every tile edge — tiled at 420px that empty frame IS
    // the grid. Now FULL-BLEED placement with torus-wrapped evaluation
    // (each jimmy evaluated at its 9 wrapped offsets, the starField
    // recipe): a jimmy that crosses an edge continues on the other side,
    // no empty band, seam-exact by construction.
    sprinkles: () => {
      const S = 256, rng = mulberry32(13);
      const N = 26;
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
          x: rng() * S, y: rng() * S, // full-bleed — the wrap below keeps the seam exact
          ang: rng() * Math.PI, len: 8 + rng() * 6, w: 2.7 + rng() * 1.1,
          body, edge: [body[0] * 0.55, body[1] * 0.38, body[2] * 0.5],
        });
      }
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        for (const s of sp) {
          // b59.117 (QA P2-1): the rotation is the same for every wrapped
          // copy — hoist it out of the offset loop (9× fewer cos/sin, no
          // visual delta). The bbox precheck skips the 8 offsets that can't
          // reach the pixel (max capsule reach ~9.3px < 12): the 9-offset
          // torus bake lands back in the old margin-bake's cost class, so
          // the candy world's first frame doesn't pay 31M extra hypots.
          const c = Math.cos(-s.ang), sn = Math.sin(-s.ang);
          // 9 wrapped offsets: a capsule near an edge is also the capsule
          // near the opposite edge (torus-exact — no clipped body, no
          // empty margin band at the seam).
          for (let kx = -1; kx <= 1; kx++) for (let ky = -1; ky <= 1; ky++) {
            const dx0 = x - s.x + kx * S, dy0 = y - s.y + ky * S;
            if (dx0 * dx0 + dy0 * dy0 > 144) continue; // 12² — 8 of 9 offsets miss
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
        }
        return [R, G, B, A];
      });
    },
    // STARLIGHT — star field (THE fingerprint): 110 small CRISP flat 5-point
    // stars + 8 bright 4-pointed stars per 256 tile — 0.5px AA edge, NO
    // halo. Points, not glows (R42).
    starField: () => {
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
    },
    // STARLIGHT — constellations: 14 nodes + a winding link chain + 3 chords,
    // 1px gaussian lines + node dots — a real line-drawing in the sky.
    // Torus-exact per-segment distance (9 endpoint offsets).
    constellations: () => {
      const S = 512, rng = mulberry32(29);
      // b44 re-shoot fold (Art Critic fail): v1's 14-node WINDING CHAIN ran
      // across the torus seams into two long parallel line families — a
      // lockable rhombus grid. Now 5 LOCAL figures (3-5 stars, short links
      // that bend at the stars — real constellations are clusters, not a
      // lattice). The constellations ARE the pattern now; there is no grid
      // to lock. NO LONG CHORDS: a
      // single long segment in a tiled plane repeats into an infinite
      // parallel family — two of them at different angles is exactly the
      // rhombus lattice the AC vetoed (re-shoot catch). Every link stays
      // inside its figure.
      // QA b44 final (MAJOR): per-figure bbox rejection — 17 links × 9
      // wrap offsets per pixel was the starlight hitch (2.3s). The figures
      // are local clusters: a pixel outside a figure's bbox does none of
      // its work. Same rng sequence as before — the figures are unchanged.
      const figs = [];
      for (let f = 0; f < 5; f++) {
        const bx = 60 + rng() * (S - 120), by = 60 + rng() * (S - 120);
        const R = 26 + rng() * 34;
        const n = 3 + ((rng() * 3) | 0);
        const nodes = [];
        for (let k = 0; k < n; k++)
          nodes.push([bx + (rng() - 0.5) * 2 * R, by + (rng() - 0.5) * 2 * R]);
        const links = [];
        for (let k = 1; k < n; k++) links.push([k - 1, k]);
        if (rng() < 0.5) links.push([0, n - 1]);
        // bbox = node extent + 10 (node glow 4.2σ ≈ 1e-4 — sub-1/255;
        // links stay inside the node hull). A node within 10px of a seam
        // has a wrapped glow at the opposite edge — there the figure
        // can't be rejected on that axis (the torus distance below
        // still handles the wrap).
        let mnx = 1e9, mxx = -1e9, mny = 1e9, mxy = -1e9, wrapX = false, wrapY = false;
        for (const [nx, ny] of nodes) {
          if (nx < 10 || nx > S - 10) wrapX = true;
          if (ny < 10 || ny > S - 10) wrapY = true;
          mnx = Math.min(mnx, nx - 10); mxx = Math.max(mxx, nx + 10);
          mny = Math.min(mny, ny - 10); mxy = Math.max(mxy, ny + 10);
        }
        figs.push({ nodes, links, mnx: wrapX ? 0 : mnx, mxx: wrapX ? S : mxx,
          mny: wrapY ? 0 : mny, mxy: wrapY ? S : mxy });
      }
      return canvasTile(S, [205, 215, 255], (x, y) => {
        let t = 0;
        for (const F of figs) {
          if (x < F.mnx || x > F.mxx || y < F.mny || y > F.mxy) continue;
          for (const [i0, i1] of F.links) {
            const [x0, y0] = F.nodes[i0], [x1, y1] = F.nodes[i1];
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
          for (const [nx, ny] of F.nodes) {
            let dx = Math.abs(x - nx); if (dx > S / 2) dx = S - dx;
            let dy = Math.abs(y - ny); if (dy > S / 2) dy = S - dy;
            const d = Math.hypot(dx, dy);
            t = Math.max(t, Math.exp(-(d * d) / (2 * 2.4 * 2.4)));
          }
        }
        return t;
      });
    },
    // STARLIGHT — nebula (the anchor): R42 fold — the soft additive pools
    // read as a glow (the player's exact complaint); now a flat milky-way
    // band. Re-shoot catch #2: the rhombus grid the AC vetoed SURVIVED the
    // constellation re-bake because it was THIS bake — two families of
    // straight diagonal stripes (1,1) and (2,-1) crossing into a lockable
    // lattice. Two families at different angles IS the rhombus. Now ONE
    // meandering stream: a single family (no crossing, exempt
    // "waves/dune arcs" class) whose centreline wanders with integer-
    // harmonic meander in u (w 1-periodic in u → F(u+1,v)=F(u,v)+1 →
    // torus-exact), core + wide halo on the same path = one feature.
    nebula: () => canvasTile(512, [150, 160, 255], (x, y) => {
      const u = x / 512, v = y / 512;
      const w = 0.06 * Math.sin(TAU * 2 * u + 1.1) + 0.045 * Math.sin(TAU * 3 * u + 2.9);
      const d = Math.sin(TAU * (u + v - 0.32 + w));
      return 0.7 * Math.exp(-(d * d) / (2 * 0.05 * 0.05))
        + 0.25 * Math.exp(-(d * d) / (2 * 0.16 * 0.16));
    }),
    // CIRCUIT — traces (THE fingerprint): 13 Manhattan walks (2-4
    // axis-aligned segments) — copper body + dark solder edge + VIA PADS
    // (bright ring, dark hole). Right-angle routing is the fingerprint.
    // Torus-exact axis-aligned segment distance.
    traces: () => {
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
      // QA b44 final (MAJOR): the 9-offset min per segment per pixel was the
      // circuit hitch (1.19s). Axis-aligned segments are SEPARABLE on the
      // torus: min over (ox,oy) of sqrt(fx²+fy²) = sqrt(min fx² + min fy²),
      // so the fixed axis folds to a 1D torus distance (skip if > 2.1) and
      // the variable axis to a 3-candidate interval clamp. Same `best`.
      const seg2 = segs.map(([x0, y0, x1, y1]) => {
        const horiz = Math.abs(x0 - x1) >= Math.abs(y0 - y1);
        const a = horiz ? x0 : y0, b = horiz ? x1 : y1;
        return { horiz, lo: Math.min(a, b), hi: Math.max(a, b), fixed: horiz ? y0 : x0 };
      });
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        const over = (c, al) => { if (al <= 0.003) return; R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al); A = al + A * (1 - al); };
        for (const s of seg2) {
          const f = s.horiz ? y : x, m = s.horiz ? x : y;
          let df = Math.abs(f - s.fixed); if (df > S / 2) df = S - df;
          if (df > 2.1) continue;
          let dm = 1e9;
          for (const ox of [-S, 0, S]) {
            const lo = s.lo + ox, hi = s.hi + ox;
            const d = m < lo ? lo - m : m > hi ? m - hi : 0;
            if (d < dm) dm = d;
          }
          const d = Math.hypot(dm, df);
          if (d < 1.15) over(copper, 1);
          else if (d < 2.1) over(edge, 0.8);
        }
        for (const [vx, vy] of vias) {
          let dx = Math.abs(x - vx); if (dx > S / 2) dx = S - dx;
          if (dx > 4.0) continue;
          let dy = Math.abs(y - vy); if (dy > S / 2) dy = S - dy;
          if (dy > 4.0) continue;
          const d = Math.hypot(dx, dy);
          if (d < 1.4) over(hole, 0.9);
          else if (d < 3.2) over(pad, 0.95);
          else if (d < 4.0) over(edge, 0.5);
        }
        return [R, G, B, A];
      });
    },
    // CIRCUIT — chip glow (the anchor): 3 huge soft rounded-square "die"
    // light pools per 512 tile — the macro-motherboard's far glow
    // (rounded-rect SDF, torus offsets, gaussian edge).
    chipGlow: () => canvasTile(512, [120, 210, 180], (x, y) => {
      const u = x / 512, v = y / 512;
      // b44 R44: the fixed 3-pool motif tiled on the exact 900px lattice
      // (coordinator re-shoot finding). Now 6 aperiodic pools — soft
      // gaussians, so the 512->900 upscale stays lossless.
      const rng = mulberry32(29);
      const chips = [];
      for (let i = 0; i < 6; i++) {
        chips.push({
          x: rng(), y: rng(),
          w: 0.26 + rng() * 0.22, h: 0.22 + rng() * 0.20, cr: 0.10,
          a: 0.45 + rng() * 0.25,
        });
      }
      // QA b44 final (MAJOR): the rounded-rect SDF is monotone in each
      // |dx|, |dy|, so min over the 9 offset pairs = f(min|dx|, min|dy|) —
      // per-axis 1D torus distances, exactly the same `best` at ~9× less
      // work (the pools are too big to bbox-reject meaningfully).
      let t = 0;
      for (const ch of chips) {
        let dx = Math.abs(u - ch.x); if (dx > 0.5) dx = 1 - dx;
        let dy = Math.abs(v - ch.y); if (dy > 0.5) dy = 1 - dy;
        const qx = dx - (ch.w / 2 - ch.cr);
        const qy = dy - (ch.h / 2 - ch.cr);
        const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - ch.cr;
        t = Math.max(t, ch.a * Math.exp(-(Math.max(0, d) ** 2) / (2 * 0.075 * 0.075)));
      }
      return t;
    }),
    // CIRCUIT — chip anchors (R42 fold, FE: "give the circuit 2-3 big
    // anchor components — one big chip package, a resistor strip, a
    // silkscreen label"). Flat fills + dark edges, kept in a 60px margin
    // (seamless by construction, like sprinkles). The macro-motherboard's
    // BIG things — without them the traces read as wallpaper.
    chipAnchors: () => {
      // b44 R44 (all-theme tiling rule; coordinator re-shoot finding): one
      // chip + one resistor per 900px tile read as a two-column chip
      // lattice. The coral recipe (b43): bake 1:1 with s, margin-contained,
      // a DIVERSE component field at rng positions. 2 chips (one big, one
      // medium) + 2 resistors + silkscreen; the 150px margin covers the
      // max extent (chip0 half 132 + pins 15 = 147px). Component sizes are
      // the old 512@900 world sizes (150px bake → 264 world, etc.), so the
      // board reads the same size, just aperiodic.
      const S = 900, rng = mulberry32(59);
      const dark = [0.10, 0.10, 0.13], pin = [0.72, 0.55, 0.25], die = [0.85, 0.68, 0.30];
      const tan = [0.80, 0.66, 0.42], leads = [0.65, 0.50, 0.25];
      const bands = [[0.12, 0.12, 0.12], [0.70, 0.12, 0.12], [0.80, 0.60, 0.15], [0.42, 0.15, 0.42]];
      const silkC = [0.85, 0.92, 0.85];
      const chips = [
        { x: 150 + rng() * (S - 300), y: 240 + rng() * (S - 480), w: 264, h: 226, cr: 18 },
        { x: 150 + rng() * (S - 300), y: 150 + rng() * (S - 300), w: 185, h: 158, cr: 14 },
      ];
      const res = [
        { x: 110 + rng() * (S - 220), y: 110 + rng() * (S - 220), w: 162, h: 35, a: rng() * Math.PI },
        { x: 110 + rng() * (S - 220), y: 110 + rng() * (S - 220), w: 130, h: 30, a: rng() * Math.PI },
      ];
      // QA b44 final (MAJOR): per-component bbox skips. The lead tip is the
      // resistor's max reach; the pin row is the chip's.
      for (const r of res) r.reach2 = (r.w / 2 + 45) * (r.w / 2 + 45) + 9;
      const silk = [
        { x: chips[0].x, y: chips[0].y - chips[0].h / 2 - 42, w: 210, h: 5 },
        { x: chips[0].x, y: chips[0].y - chips[0].h / 2 - 28, w: 140, h: 5 },
      ];
      const rrDist = (px, py, cx, cy, w, h, cr) => {
        const qx = Math.abs(px - cx) - (w / 2 - cr), qy = Math.abs(py - cy) - (h / 2 - cr);
        return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - cr;
      };
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        const over = (c, al) => {
          if (al <= 0.003) return;
          R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al);
          A = al + A * (1 - al);
        };
        for (const ch of chips) {
          // QA b44 final (MAJOR): bbox skip — the pin row is the chip's max
          // extent; outside it nothing draws (pins, body, die, notch).
          if (Math.abs(x - ch.x) > ch.w / 2 + 16 || Math.abs(y - ch.y) > ch.h / 2 + 16) continue;
          // chip pins — one per ~15px (gold, flat)
          const nLong = Math.round(ch.w / 15), nShort = Math.round(ch.h / 15);
          for (let i = 0; i < nLong; i++) {
            const px = ch.x - ch.w / 2 + ((i + 0.5) / nLong) * ch.w;
            if (Math.abs(x - px) < 5 && Math.abs(y - (ch.y - ch.h / 2 - 8)) < 7) over(pin, 1);
            if (Math.abs(x - px) < 5 && Math.abs(y - (ch.y + ch.h / 2 + 8)) < 7) over(pin, 1);
          }
          for (let i = 0; i < nShort; i++) {
            const py = ch.y - ch.h / 2 + ((i + 0.5) / nShort) * ch.h;
            if (Math.abs(y - py) < 5 && Math.abs(x - (ch.x - ch.w / 2 - 8)) < 7) over(pin, 1);
            if (Math.abs(y - py) < 5 && Math.abs(x - (ch.x + ch.w / 2 + 8)) < 7) over(pin, 1);
          }
          // chip body + lit die + notch dot
          const dChip = rrDist(x, y, ch.x, ch.y, ch.w, ch.h, ch.cr);
          if (dChip < 0) over(dark, 1); else if (dChip < 1.5) over(dark, 0.5);
          const dDie = rrDist(x, y, ch.x, ch.y, ch.w * 0.49, ch.h * 0.48, 6);
          if (dDie < 0) {
            over(die, 0.95);
            if (Math.hypot(x - (ch.x - ch.w * 0.15), y - (ch.y - ch.h * 0.16)) < 5) over([0.05, 0.05, 0.07], 0.9);
          }
        }
        for (const rs of res) {
          // resistor: copper leads + tan body + four colour bands.
          // QA b44 final (MAJOR): reach = lead tip (w/2+45, |ly|<3); outside
          // the reach circle nothing draws, no rotation math needed.
          const dx = x - rs.x, dy = y - rs.y;
          if (dx * dx + dy * dy > rs.reach2) continue;
          const c = Math.cos(-rs.a), s = Math.sin(-rs.a);
          const lx = dx * c - dy * s, ly = dx * s + dy * c;
          if (Math.abs(ly) < 3 && lx > rs.w / 2 && lx < rs.w / 2 + 45) over(leads, 1);
          if (Math.abs(ly) < 3 && lx < -rs.w / 2 && lx > -rs.w / 2 - 45) over(leads, 1);
          const dRes = rrDist(lx, ly, 0, 0, rs.w, rs.h, 4);
          if (dRes < 0) over(tan, 1); else if (dRes < 1) over(tan, 0.5);
          for (let i = 0; i < 4; i++) {
            const bx = -rs.w / 2 + 20 + i * (rs.w / 6);
            if (Math.abs(lx - bx) < 6 && Math.abs(ly) < rs.h / 2 + 1) over(bands[i], 0.9);
          }
        }
        // silkscreen label bars (the board's white printing)
        for (const bar of silk) {
          if (Math.abs(x - bar.x) < bar.w / 2 && Math.abs(y - bar.y) < bar.h / 2 + 0.5) over(silkC, 0.55);
        }
        return [R, G, B, A];
      });
    },
    // ================= R43 — the second SOLID-OBJECT batch (b43) =
    // Same seamless-by-construction rules: torus noise (pnoise) for mottle,
    // integer-frequency bands for wrap-exact patterns, margin-contained
    // objects for the fingerprints.
    // OCEAN — god rays (anchor): 3 diagonal light shafts, integer frequency
    // (period 1 in both axes), soft gaussian.
    godRays: () => canvasTile(512, [180, 230, 240], (x, y) => {
      const u = x / 512, v = y / 512;
      // b44 re-shoot fold (Art Critic): three fixed-frequency shaft families
      // crossed into a lockable diamond lattice. A periodic wobble (integer
      // harmonics — torus-exact) bends the shafts and de-evens their gaps:
      // still light shafts, no grid.
      const w = 0.9 * Math.sin(TAU * (2 * u + v) + 0.7)
        + 0.6 * Math.sin(TAU * (u + 3 * v) + 2.1)
        + 0.4 * Math.sin(TAU * (4 * u + 2 * v) + 4.0);
      const shaft = (a, b, c, ww) => Math.exp(-(Math.sin(TAU * (a * u + b * v - c) + w) ** 2) / (2 * ww * ww));
      return Math.max(0.55 * shaft(2, 1, 0.15, 0.05), 0.4 * shaft(1, 2, 0.5, 0.07), 0.3 * shaft(3, 1, 0.75, 0.045));
    }),
    // OCEAN — sandy floor mottle (source-over).
    seaFloor: () => canvasTile(256, [210, 190, 150], (x, y) => {
      const u = x / 256, v = y / 256;
      return 0.3 + 0.5 * (0.6 * pnoise(u * 3, v * 3, 3, 71) + 0.4 * pnoise(u * 7, v * 7, 7, 77));
    }),
    // OCEAN — coral heads + kelp (fingerprint). b43 self-review: the v1 head
    // (4 equal lobes at 90°) read as a WALLPAPER GRID OF FLOWER CROSSES and
    // outshouted the sardine swarm. Now: 4 BIG irregular heads (random lobe
    // count/angle, some branching stalks instead of lobes) in MUTED tones
    // (mixed toward the sea base — the coral is set-dressing, not confetti),
    // + 4 slow kelp strands for vertical movement.
    coral: () => {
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
      // QA b44 final (MAJOR): bbox rejection — this 900px per-pixel bake was
      // the campaign's slowest (3.87s). Kelp: skip the sin for pixels outside
      // the strand's sway envelope; heads: skip every distance for pixels
      // outside the head's part-union bbox (all parts margin-contained, no
      // wrap needed).
      for (const k of kelp) { k.mnx = k.x - k.amp - k.w; k.mxx = k.x + k.amp + k.w; }
      for (const h of heads) {
        const hr = h.r * 0.55;
        let mnx = h.x - hr - 1.5, mxx = h.x + hr + 1.5, mny = h.y - hr - 1.5, mxy = h.y + hr + 1.5;
        for (const l of h.lobes) {
          const lx = h.x + Math.cos(l.ang) * h.r * l.dist, ly = h.y + Math.sin(l.ang) * h.r * l.dist, rr = h.r * l.sz;
          mnx = Math.min(mnx, lx - rr); mxx = Math.max(mxx, lx + rr);
          mny = Math.min(mny, ly - rr); mxy = Math.max(mxy, ly + rr);
        }
        if (h.stalk) {
          const sy = h.y - hr;
          for (const off of [-0.25, 0.3]) {
            mnx = Math.min(mnx, h.x + off * h.r * 0.8 - 2.4); mxx = Math.max(mxx, h.x + off * h.r * 0.8 + 2.4);
            mny = Math.min(mny, sy - h.r * (0.6 + Math.abs(off)) - 2.4);
          }
        }
        h.mnx = mnx; h.mxx = mxx; h.mny = mny; h.mxy = mxy;
      }
      const kd = (px, q) => { let d = Math.abs(px - q); if (d > S / 2) d = S - d; return d; };
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        const over = (c, al) => { if (al <= 0.003) return; R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al); A = al + A * (1 - al); };
        for (const k of kelp) {
          if (x < k.mnx || x > k.mxx) continue;
          // a wavy vertical strand (sin of v, period 1 — wrap-exact)
          const kx = k.x + Math.sin(TAU * v + k.ph) * k.amp;
          if (kd(x, kx) < k.w / 2) over([0.18, 0.42, 0.38], 0.8);
        }
        for (const h of heads) {
          if (x < h.mnx || x > h.mxx || y < h.mny || y > h.mxy) continue;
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
    },
    // GARDEN — grass mottle (anchor).
    meadow: () => canvasTile(256, [90, 160, 70], (x, y) => {
      const u = x / 256, v = y / 256;
      return 0.3 + 0.55 * (0.6 * pnoise(u * 4, v * 4, 4, 101) + 0.4 * pnoise(u * 9, v * 9, 9, 107));
    }),
    // GARDEN — a winding dirt path (source-over): a broad S-band, noise-edged.
    dirtPath: () => canvasTile(512, [150, 110, 66], (x, y) => {
      const u = x / 512, v = y / 512;
      const center = 0.5 + 0.16 * Math.sin(TAU * (v * 2 + 0.1 * Math.sin(TAU * u)));
      const d = Math.abs(u - center);
      return Math.max(0, 0.85 * Math.exp(-(d * d) / (2 * 0.06 * 0.06)) + 0.2 * pnoise(u * 6, v * 6, 6, 113));
    }),
    // GARDEN — flowers + blades (fingerprint). b43 self-review: v1's 14
    // tiny (7-13px) flowers were invisible at phone scale — the meadow's
    // only fingerprint was the grass blades. 10 bigger flowers (11-18px)
    // with a visible centre now.
    // R59.18 (AC 20-grid comparative pass: GARDEN↔CANDY "the most samey
    // pair" — both read as a field of small pale specks on a soft ground):
    // the flowers were solid DISCS, which at a glance ARE the specks. Now
    // each flower is a real little DAISY — 5-6 petals around a warm
    // centre — same r, same count, same alpha (the R43 FE fold "the
    // decoration recedes; the swarm leads" is untouched: size/weight vs
    // the aphid swarm is identical, only the form gains its referent),
    // same warm palette (R59.1 channel contract: no cool/enemy hue).
    flowers: () => {
      const S = 512, rng = mulberry32(113);
      // R59.1 (device: "the background flowers look a bit similar to the
      // enemies, making it hard to read"): the periwinkle petal sat in the
      // enemies' own cool violet-blue channel (#c8a0ff/#a888ff/#8870e0) at
      // the same dot size. The channel contract (b56): COOL = threat,
      // WARM = the world. The fourth petal is a warm cream now (daisies) —
      // no flower carries the enemy hue.
      const cols = [[0.95, 0.72, 0.82], [0.95, 0.85, 0.5], [0.99, 0.92, 0.72], [0.9, 0.55, 0.62]];
      const fl = [];
      for (let i = 0; i < 10; i++) {
        const x = 40 + rng() * (S - 80), y = 40 + rng() * (S - 80), r = 11 + rng() * 7;
        // 5-6 petals, per-flower rotation; petal orbit + radius keep the
        // whole flower within r (margin 40 holds: no tile seam crossing).
        const n = 5 + ((rng() * 2) | 0), rot = rng() * TAU;
        const pr = r * 0.42, orbit = r * 0.55;
        const petals = [];
        for (let p = 0; p < n; p++) {
          const a = rot + (p / n) * TAU;
          petals.push({ x: x + Math.cos(a) * orbit, y: y + Math.sin(a) * orbit });
        }
        fl.push({ x, y, col: cols[(rng() * cols.length) | 0], petals, pr, core: r * 0.3 });
      }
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
          for (const p of f.petals) {
            const dx = x - p.x, dy = y - p.y;
            if (dx > f.pr + 1 || dx < -f.pr - 1 || dy > f.pr + 1 || dy < -f.pr - 1) continue;
            if (dx * dx + dy * dy < f.pr * f.pr) over(f.col, 1);
          }
          const dx = x - f.x, dy = y - f.y;
          if (dx * dx + dy * dy < f.core * f.core) over([1, 0.95, 0.6], 0.95);
        }
        return [R, G, B, A];
      });
    },
    // MYTH — marble floor (anchor). b43 self-review fold #2: the v1 was ONLY
    // bright cream veins on the dark bg (a single-colour canvasTile), so it read
    // as a cracked-ice MESH, not marble. Now a real floor: a 3×3 grid of large
    // slabs with a subtle per-slab tone + thin dark seams — a flat stone surface
    // the greek key and column ghosts sit ON.
    marble: () => {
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
    },
    // MYTH — Greek-key meander (source-over): a repeating square-wave border
    // in two horizontal bands. b43 self-review: at full gold it outshouted
    // the marble floor (the frame read as dashed rails) — the colour is a
    // MUTED antique gold now; the layer's alpha does the rest (config 0.5→0.18).
    greekeye: () => canvasTile(256, [150, 128, 80], (x, y) => {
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
    columns: () => {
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
    },
    // PANTRY — checkered tablecloth (anchor). b43 self-review: v1's 8-cell
    // 0.16/0.5 contrast read as a GIANT BROWN CHESSBOARD (the frame's
    // protagonist). Now 12 cells, closer tones (0.10/0.28) — the cloth is
    // the SURFACE, and the config α (0.30→0.13) keeps it under the crumbs.
    // b59.88 (AC #1, device: "nasty brown background"): the mud field is
    // dead. The old brown check sat at 0.13 alpha over a brown gradient —
    // a shimmer in mud; the frame's protagonist was "brown". Now the cloth
    // is the SURFACE (α 0.92 in config): a cream weave with red threads,
    // a deeper red at the crossings — a real gingham's three values, the
    // kitchen's strongest archetype. The even weave is the SUBJECT
    // (guardrail-exempt regularity, the desert's positive example). 512²
    // bake (the R46 downscale rule — threads stay crisp).
    // b59.88 AC re-verify fold: the check was a washed salmon and the
    // loudest layer in the frame. Now: a DEEPER, CLEANER red (less green —
    // true gingham red, not salmon) on a calmer 5-pair weave — more
    // character, less shouting, and the player's amber pulls away from a
    // true red better than from salmon.
    tablecloth: () => objTile(512, (u, v, x, y) => {
      const g = 512 / 5; // one red+cream thread pair (×5 = exactly 512: torus-exact)
      const vu = (x % g) < g * 0.5; // a red vertical thread
      const vv = (y % g) < g * 0.5; // a red horizontal thread
      if (vu && vv) return [0.72, 0.20, 0.17, 1]; // the crossing: deep red
      if (vu || vv) return [0.85, 0.30, 0.25, 1]; // one thread: clean red
      return [0.95, 0.91, 0.84, 1];               // the cream weave
    }),
    // PANTRY — crumb mottle (source-over).
    crumbs: () => canvasTile(256, [200, 170, 120], (x, y) => {
      const u = x / 256, v = y / 256;
      return 0.25 + 0.5 * pnoise(u * 8, v * 8, 8, 137);
    }),
    // PANTRY — plates + utensils (fingerprint). b43 self-review: v1's plates
    // were GIANT PALE BLOBS (53-81px at phone scale) and the "fork/knife"
    // read as chopsticks. Now: 3 small plates drawn as RINGS (a plate from
    // above is a rim with a recessed well, not a filled disc) in a subdued
    // china tone, + a real fork (3 tines) and knife (blade + handle) in
    // muted steel.
    utensils: () => {
      const S = 512, rng = mulberry32(139);
      const plates = [];
      for (let i = 0; i < 3; i++) plates.push({ x: 110 + rng() * (S - 220), y: 110 + rng() * (S - 220), r: 24 + rng() * 14 });
      const fx = 0.30 * S, fy = 0.32 * S;   // fork, upper-left, pointing up
      const kx = 0.70 * S, ky = 0.72 * S;   // knife, lower-right, pointing up
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        const over = (c, al) => { if (al <= 0.003) return; R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al); A = al + A * (1 - al); };
        // b59.88 (AC #3/#4/#5): the plates SIT on the cloth — a soft
        // contact shadow (light from upper-left), ivory china a shade under
        // the cloth's white, a recessed well. The cutlery is DARK steel
        // with one bright glint along the edge — readable at phone scale,
        // and the frame's one elongated element (AC #6: the circular
        // overload).
        const china = [0.88, 0.85, 0.78], well = [0.68, 0.64, 0.55],
              steel = [0.40, 0.43, 0.49], glint = [0.96, 0.98, 1.0];
        // pass 1: the contact shadows (offset down-right of each plate)
        for (const p of plates) {
          let dx = Math.abs(x - (p.x + p.r * 0.18)); if (dx > S / 2) dx = S - dx;
          let dy = Math.abs(y - (p.y + p.r * 0.24)); if (dy > S / 2) dy = S - dy;
          const d = Math.hypot(dx, dy);
          if (d < p.r * 1.15) over([0.24, 0.18, 0.12], 0.20 * (1 - d / (p.r * 1.15)));
        }
        // pass 2: the plates themselves
        for (const p of plates) {
          let dx = Math.abs(x - p.x); if (dx > S / 2) dx = S - dx;
          let dy = Math.abs(y - p.y); if (dy > S / 2) dy = S - dy;
          const d = Math.hypot(dx, dy);
          if (d < p.r * 0.72) over(well, 0.9);             // the recessed well
          if (d > p.r * 0.72 && d < p.r) over(china, 0.95); // the rim ring
          if (d > p.r && d < p.r + 1.2) over([0.45, 0.42, 0.36], 0.6);
        }
        // fork: 3 tines + neck + handle, dark steel + a glint line
        for (const t of [-5, 0, 5])
          if (Math.abs(x - fx - t) < 1.8 && y > fy - 32 && y < fy - 16) over(steel, 0.9);
        if (Math.abs(x - fx) < 5 && y > fy - 17 && y < fy - 11) over(steel, 0.9);
        if (Math.abs(x - fx) < 2.6 && y > fy - 12 && y < fy + 28) over(steel, 0.9);
        if (Math.abs(x - fx + 1.4) < 1 && y > fy - 12 && y < fy + 28) over(glint, 0.55);
        // knife: blade (rounded tip) + handle, glint along the blade edge
        if (Math.abs(x - kx) < 6 && y > ky - 28 && y < ky) over(steel, 0.9);
        if (Math.hypot(x - kx, y - (ky - 28)) < 6 && y < ky - 28) over(steel, 0.9);
        if (Math.abs(x - kx) < 3.2 && y > ky && y < ky + 28) over(steel, 0.9);
        if (Math.abs(x - kx + 4.6) < 1 && y > ky - 28 && y < ky) over(glint, 0.6);
        return [R, G, B, A];
      });
    },
    // ---- R44 bakes: numbers / desert / microbe / space ----
    // NUMBERS — chalk dust (anchor). b44 player fold: the v1 pnoise mottle
    // read as "big blurry blobs". Now what an ERASED board actually has:
    // fine dust grain (per-pixel hash — no correlated structure, so no seam)
    // under thin horizontal eraser scrubs (pnoise stretched tall, integer
    // period → wrap-exact).
    // v2 re-shoot catch: the 15 stretched stripes read as a curtain — now a
    // FEW BROAD eraser patches (4 soft pnoise cells, broken along u by a
    // second noise so no patch runs the full width).
    chalkDust: () => canvasTile(512, [220, 235, 225], (x, y) => {
      const u = x / 512, v = y / 512;
      const grain = hash2(x, y, 191);
      // 3x2 blob field (not 4x4): fewer, broader patches — a 4x4 of soft
      // blobs is its own visible grid (re-shoot player fold).
      // R45 seam fix: the v*2 axis needs its own period (py 2), not the x
      // axis' 3 — a shared period left a luminance jump at the tile seam.
      const scrub = pnoise(u * 3, v * 2, 3, 211, 2);
      const patch = pnoise(u * 9 + 40, v * 2, 3, 97, 2);
      const smudge = Math.max(0, scrub - 0.60) * Math.max(0, patch - 0.42);
      return (grain > 0.88 ? (grain - 0.88) * 3.0 : 0) * 0.6 + smudge * 1.5;
    }),
    // NUMBERS — faint erased equations (fingerprint). Chalk glyphs (Σ π ∫ ×
    // + 7 √ ∞ x²) as short strokes, a few soft eraser smudges underneath.
    // Segment-distance bake (the R43 coral-stalk hot-path fix: one
    // point-to-segment test, not a sample walk). Glyphs 60px off the seams.
    equations: () => {
      // b44 re-shoot fold (FE borderline + Art Critic fail: the same
      // equation block repeated at the 1-tile period — the cleanest tile
      // exposure in the batch): the board is now ONE 1400px bake at s:1440,
      // wider than the phone viewport, so no two copies of any row share a
      // frame (the farPlanet recipe). The irregular row rhythm below does
      // the rest of the work.
      const S = 1400, rng = mulberry32(233);
      const GLYPHS = {
        sigma:  [[0, 0, 1, 0], [1, 0, 0, 0.5], [0, 0.5, 1, 1], [0, 1, 1, 1]],
        pi:     [[0, 0, 1, 0], [0.15, 0, 0.15, 1], [0.85, 0, 0.85, 1]],
        integral: [[0.6, -0.1, 0.45, 0], [0.45, 0, 0.45, 1], [0.45, 1, 0.3, 1.1]],
        times:  [[0, 0, 1, 1], [1, 0, 0, 1]],
        plus:   [[0, 0.5, 1, 0.5], [0.5, 0, 0.5, 1]],
        equals: [[0, 0.25, 1, 0.25], [0, 0.75, 1, 0.75]],
        seven:  [[0, 0, 1, 0], [1, 0, 0.35, 1]],
        sqrt:   [[0, 0.5, 0.25, 0.8], [0.25, 0.8, 0.45, 0.2], [0.45, 0.2, 1, 0.2]],
        inf:    [[0.05, 0.5, 0.45, 0.2], [0.45, 0.2, 0.9, 0.5], [0.9, 0.5, 0.5, 0.8], [0.5, 0.8, 0.05, 0.5]],
        x2:     [[0.1, 0, 0.45, 1], [0.45, 0, 0.1, 1], [0.65, 0.15, 0.9, 0.4], [0.9, 0.4, 0.65, 0.65]],
      };
      const names = Object.keys(GLYPHS);
      // b44 player fold: v1 placed single glyphs at random spots — they read
      // as "scattered confetti", not equations. Now they are WRITTEN ROWS,
      // some crisp chalk, some half-erased. Re-shoot player fold: the EVEN
      // 6-row grid tiled into a visible row lattice (an even grid mirrors
      // onto itself, so the flip couldn't break it; the player: "still very
      // obviously tiled"). Real blackboard rhythm instead: IRREGULAR row
      // spacing (wide gaps, tight gaps), 1-4 glyphs per line, variable glyph
      // size — the eye can't lock a period, and the flip's mirror now lands
      // the rows at DIFFERENT heights in flipped cells. QA B1 fold: all
      // rotation/endpoint math is hoisted to layout; the pixel loop is a
      // bounding-box skip + point-to-segment.
      const segs = [];
      let y = 40 + rng() * 26;
      while (y < S - 60) {
        const n = 1 + Math.floor(rng() * 4);              // 1-4 symbols
        const s = 20 + rng() * 14;                        // glyph size
        const halfW = (n * s * 1.15) / 2 + 6;
        if (halfW * 2 < S - 140) {
          const cx = 70 + halfW + rng() * (S - 140 - 2 * halfW);
          const rot = (rng() - 0.5) * 0.07;               // a hand, not a typesetter
          const c = Math.cos(rot), s2 = Math.sin(rot);
          const alpha = rng() < 0.3 ? 0.30 : 0.85;        // erased vs crisp
          for (let k = 0; k < n; k++) {
            const gx = cx + (k - (n - 1) / 2) * s * 1.15;   // glyph centre
            const gy = y;
            const g = GLYPHS[names[Math.floor(rng() * names.length)]];
            for (const sg of g) {
              const ax = gx + (sg[0] - 0.5) * s * c - (sg[1] - 0.5) * s * s2;
              const ay = gy + (sg[0] - 0.5) * s * s2 + (sg[1] - 0.5) * s * c;
              const bx = gx + (sg[2] - 0.5) * s * c - (sg[3] - 0.5) * s * s2;
              const by = gy + (sg[2] - 0.5) * s * s2 + (sg[3] - 0.5) * s * c;
              const dx = bx - ax, dy = by - ay;
              const pad = 3.5;
              segs.push({ ax, ay, dx, dy, L2: dx * dx + dy * dy || 1, a: alpha,
                mnx: Math.min(ax, bx) - pad, mxx: Math.max(ax, bx) + pad,
                mny: Math.min(ay, by) - pad, mxy: Math.max(ay, by) + pad });
            }
          }
        }
        y += 46 + rng() * 105;                            // uneven rhythm
      }
      const smudges = [];   // 2 soft eraser ghosts, margin by construction
      for (let i = 0; i < 2; i++)
        smudges.push({ x: 110 + rng() * (S - 220), y: 110 + rng() * (S - 220),
          rx: 50 + rng() * 40, ry: 16 + rng() * 10 });
      return objTile(S, (u, v, x, y) => {
        let A = 0;
        for (const s of smudges) {
          const d = Math.hypot((x - s.x) / s.rx, (y - s.y) / s.ry);
          if (d < 1) A = Math.max(A, (1 - d) * 0.14);
        }
        for (const sg of segs) {
          if (x < sg.mnx || x > sg.mxx || y < sg.mny || y > sg.mxy) continue;
          let t = ((x - sg.ax) * sg.dx + (y - sg.ay) * sg.dy) / sg.L2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const d = Math.hypot(x - (sg.ax + t * sg.dx), y - (sg.ay + t * sg.dy));
          if (d < 2.6) A = Math.max(A, (1 - d / 2.6) * sg.a);
        }
        return A <= 0.003 ? [0, 0, 0, 0] : [0.88, 0.93, 0.89, A];
      });
    },
    // NUMBERS — chalk smears (b50's mid band). b50 player fold: the board
    // read FLAT — "only one parallax layer far away so no frame of
    // reference" (two layers at z 0.05/0.10, both one 2880px tile, the
    // equations drift [0,0] — the only visible content crawled at 10% of
    // camera speed, the original first-level flatness). b50 made it the
    // campaign's first MIDGROUND band (z 0.16); b59.22 retired the mid
    // bands for good — the whole stack is the solid 1:1 floor now.
    // Content = BROAD SOFT eraser sweeps — formless on purpose
    // (a symbol in this band would blur the enemy/pickup channel the player
    // flagged in the same playtest), an aperiodic rng field (the candy-dome
    // recipe) that is SEPARABLE per axis, so the torus wrap is exact: a
    // sweep crossing the seam reappears as the same sweep.
    chalkSmears: () => {
      const S = 768, rng = mulberry32(411);
      const sm = [];
      for (let i = 0; i < 6; i++) {
        // b50 AC fold: one patch (rounder, darker) read as a stain/shadow —
        // every sweep is now strongly directional (long axis ≥ ~2.8× the
        // short) and the alpha range is narrowed so no patch sits darker
        // than its neighbours.
        const wide = rng() < 0.5;              // an eraser sweep: long one way
        const rl = 0.34 + rng() * 0.20, rs = 0.06 + rng() * 0.06;
        sm.push({
          x: rng(), y: rng(),
          rx: wide ? rl : rs,                  // in tile units
          ry: wide ? rs : rl,
          a: 0.44 + rng() * 0.14,
          q: 1.6 + rng() * 1.2,                // falloff hardness
        });
      }
      return objTile(S, (u, v) => {
        let A = 0;
        for (const b of sm) {
          let du = Math.abs(u - b.x); if (du > 0.5) du = 1 - du;
          let dv = Math.abs(v - b.y); if (dv > 0.5) dv = 1 - dv;
          const t = 1 - Math.pow(du / b.rx, 2) - Math.pow(dv / b.ry, 2);
          if (t > 0) A = Math.max(A, Math.pow(t, b.q) * b.a);
        }
        return A <= 0.004 ? [0, 0, 0, 0] : [0.88, 0.93, 0.89, A];
      });
    },
    // DESERT — wind ripples (anchor): diagonal dune bands. Wrap-exact: every
    // sine argument is an integer combination of u and v.
    duneRipples: () => canvasTile(700, [228, 190, 128], (x, y) => {
      const u = x / 700, v = y / 700;
      // b44 FE fold #1: v1's two-direction nested sine read as a hard
      // zigzag grid. Now BROAD dune arcs — 3 long-wavelength bands per tile
      // (along v) gently undulating along u, low contrast (0.34 ± 0.16).
      // Wrap-exact: every sine argument an integer combination of TAU·u/v.
      return 0.34 + 0.16 * Math.sin(TAU * 3 * v + 1.1 * Math.sin(TAU * 2 * u));
    }),
    // DESERT — dry-mud cracks (source-over): a few jagged dark cracks,
    // clamped 40px off the seams (crack width 1.8px → no seam clip).
    sandCracks: () => {
      const S = 512, rng = mulberry32(239);
      const cracks = [];
      for (let i = 0; i < 5; i++) {
        const pts = [];
        let cx = 60 + rng() * (S - 120), cy = 60 + rng() * (S - 120);
        pts.push([cx, cy]);
        for (let k = 0; k < 4; k++) {
          cx = Math.max(40, Math.min(S - 40, cx + (rng() - 0.5) * 90));
          cy = Math.max(40, Math.min(S - 40, cy + (rng() - 0.5) * 90));
          pts.push([cx, cy]);
        }
        cracks.push(pts);
      }
      return objTile(S, (u, v, x, y) => {
        let A = 0;
        for (const pts of cracks)
          for (let k = 1; k < pts.length; k++) {
            const [ax, ay] = pts[k - 1], [bx, by] = pts[k];
            const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
            let t = ((x - ax) * dx + (y - ay) * dy) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
            const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
            if (d < 1.8) A = Math.max(A, (1 - d / 1.8) * 0.8);
          }
        return A <= 0.003 ? [0, 0, 0, 0] : [0.35, 0.24, 0.12, A];
      });
    },
    // DESERT — saguaros (fingerprint): 2 per 900px tile — a trunk capsule +
    // 1-2 arms (a capsule = segment + radius). Muted green with a dark rim.
    // Margin 160 (max cactus reach from its centre ≈ 115px).
    cacti: () => {
      const S = 900, rng = mulberry32(241);
      const caps = [];   // [x0, y0, x1, y1, radius]
      for (let i = 0; i < 2; i++) {
        const cx = 160 + rng() * (S - 320), cy = 160 + rng() * (S - 320);
        const h = 90 + rng() * 40, w = 13 + rng() * 5;
        caps.push([cx, cy + h / 2, cx, cy - h / 2, w]);          // trunk
        const side = rng() < 0.5 ? -1 : 1;
        const ay = cy - h * (0.1 + rng() * 0.25);
        const ax2 = cx + side * (w + 16);
        caps.push([cx, ay, ax2, ay, w * 0.7]);                    // arm out
        caps.push([ax2, ay, ax2, ay - 30 - rng() * 16, w * 0.7]); // arm up
        if (rng() < 0.7) {
          const ay2 = cy + h * (0.05 + rng() * 0.2);
          const ax3 = cx - side * (w + 14);
          caps.push([cx, ay2, ax3, ay2, w * 0.7]);
          caps.push([ax3, ay2, ax3, ay2 - 26 - rng() * 14, w * 0.7]);
        }
      }
      const distSeg = (x, y, x0, y0, x1, y1) => {
        const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy;
        let t = ((x - x0) * dx + (y - y0) * dy) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        return Math.hypot(x - (x0 + t * dx), y - (y0 + t * dy));
      };
      return objTile(S, (u, v, x, y) => {
        let A = 0, edge = 0;
        for (const c of caps) {
          const d = distSeg(x, y, c[0], c[1], c[2], c[3], c[4]);
          if (d < c[4]) A = 1;
          else if (d < c[4] + 2.2 && edge < 1) edge = 1;
        }
        if (A >= 1) return [0.42, 0.58, 0.42, 0.9];
        if (edge >= 1) return [0.2, 0.32, 0.22, 0.55];
        return [0, 0, 0, 0];
      });
    },
    // MICROBE — agar gel (anchor): soft nutrient mottle.
    agarBase: () => canvasTile(600, [115, 158, 102], (x, y) => {
      const u = x / 600, v = y / 600;
      return 0.25 + 0.45 * pnoise(u * 5, v * 5, 5, 251);
    }),
    // MICROBE — growth rings (faint): soft circular colony fronts. Torus
    // distance to each ring centre (S/2 wrap).
    agarRings: () => canvasTile(900, [190, 230, 160], (x, y) => {
      let a = 0;
      for (const [cx, cy, R] of [[270, 360, 120], [640, 220, 90], [450, 690, 150]]) {
        let dx = Math.abs(x - cx); if (dx > 450) dx = 900 - dx;
        let dy = Math.abs(y - cy); if (dy > 450) dy = 900 - dy;
        const d = Math.hypot(dx, dy) - R;
        a = Math.max(a, Math.exp(-(d * d) / 162) * 0.5);
      }
      return a;
    }),
    // MICROBE — colony dot clusters (fingerprint): 6 dot clusters + 2 ring
    // colonies (cream / pink). Torus distance per dot, 90px seam margin.
    colonies: () => {
      const S = 800, rng = mulberry32(257);
      const dots = [];
      for (let i = 0; i < 6; i++) {
        const cx = 90 + rng() * (S - 180), cy = 90 + rng() * (S - 180);
        const n = 6 + Math.floor(rng() * 9), spread = 30 + rng() * 25;
        const col = rng() < 0.5 ? [0.9, 0.85, 0.7] : [0.85, 0.6, 0.65];
        for (let k = 0; k < n; k++)
          dots.push({ x: cx + (rng() - 0.5) * spread * 2, y: cy + (rng() - 0.5) * spread * 2, r: 2.5 + rng() * 2, col });
      }
      for (let i = 0; i < 2; i++) {
        const cx = 100 + rng() * (S - 200), cy = 100 + rng() * (S - 200);
        const R = 26 + rng() * 14, n = 10 + Math.floor(rng() * 4);
        const col = rng() < 0.5 ? [0.9, 0.85, 0.7] : [0.85, 0.6, 0.65];
        for (let k = 0; k < n; k++) {
          const a = (k / n) * TAU + rng() * 0.2;
          dots.push({ x: cx + Math.cos(a) * R, y: cy + Math.sin(a) * R, r: 2.5 + rng() * 1.5, col });
        }
      }
      for (const d of dots) d.r2 = d.r * d.r;   // QA B1: precompute
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        const over = (c, al) => { R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al); A = al + A * (1 - al); };
        for (const d of dots) {
          let dx = Math.abs(x - d.x); if (dx > S / 2) dx = S - dx;
          if (dx > d.r) continue;                // QA B1: bbox skip (~99% of px)
          let dy = Math.abs(y - d.y); if (dy > S / 2) dy = S - dy;
          if (dy > d.r) continue;
          if (dx * dx + dy * dy < d.r2) over(d.col, 0.85);   // no hypot
        }
        return [R, G, B, A];
      });
    },
    // SPACE — star field (anchor, additive): a cell-hashed star dot field.
    // Integer cell count + dots contained in their cell = wrap-exact.
    // R46: renamed from starField (QA fold — the double definition made
    // JS keep THIS one, so starlight secretly ran space's bake since b44).
    starFieldDeep: () => canvasTile(700, [200, 210, 255], (x, y) => {
      const N = 35, cs = 700 / N;
      const ix = Math.floor(x / cs), iy = Math.floor(y / cs);
      const h = mulberry32(ix * 731 + iy * 397 + 263);
      if (h() > 0.45) return 0;
      const ox = cs * (0.15 + h() * 0.7), oy = cs * (0.15 + h() * 0.7);
      const d = Math.hypot(x - ix * cs - ox, y - iy * cs - oy);
      const bright = h() < 0.12;
      const r = bright ? 2.2 : 1.1;
      return d < r ? (1 - d / r) * (bright ? 1 : 0.55) : 0;
    }),
    // SPACE — nebula haze (additive): a soft milky mottle.
    nebulaHaze: () => canvasTile(900, [140, 120, 200], (x, y) => {
      const u = x / 900, v = y / 900;
      return 0.15 + 0.5 * pnoise(u * 3, v * 3, 3, 269);
    }),
    farPlanet: () => {
      // b44 player + FE fold: v1 was a mid-sized ringed planet repeated on a
      // visible 900px grid — it out-shone the player and stole the portal's
      // "ringed planet" idea. Now ONE quiet distant giant: small, faint, in
      // a corner of a 1440px tile (wider than the phone viewport at bs 0.5,
      // so it never repeats across the width; the per-cell flip varies its
      // corner on the vertical repeat).
      const S = 1440, cx = 320, cy = 300, R = 62;
      return objTile(S, (u, v, x, y) => {
        const d = Math.hypot(x - cx, y - cy);
        if (d < R) {
          const band = 0.12 * Math.sin((y - cy) * 0.05 + Math.sin(x * 0.011) * 0.8);
          const limb = 1 - 0.3 * Math.max(0, (d - R * 0.7) / (R * 0.3));
          return [0.42 + band * 0.4, 0.40 + band * 0.3, 0.52 + band * 0.3, (0.30 - band) * limb];
        }
        const rx = 100, ry = 24, rot = -0.35, ca = Math.cos(rot), sa = Math.sin(rot);
        const lx = ca * (x - cx) + sa * (y - cy), ly = -sa * (x - cx) + ca * (y - cy);
        const e = Math.hypot(lx / rx, ly / ry);
        if (Math.abs(e - 1) < 0.03) return [0.55, 0.53, 0.65, 0.22];
        return [0, 0, 0, 0];
      });
    },
    // ================= b45 — the final four (storm/swamp/crystal/mecha) ==
    // The all-theme tiling rule (R44, AGENTS.md) applies: no lockable period,
    // per-cell flip + jitter for discrete object fields (margin > jit),
    // noflip for continuous mottles, aperiodic noise for fields.
    // STORM — bruised sky mottle (the anchor): 2-octave pnoise, 8:5 anisotropy
    // = stretched weather streaks, never a round-blob field. R45: per-axis
    // periods (px=fx, py=fy) — one shared period seams the y axis.
    stormMottle: () => canvasTile(512, [105, 108, 150], (x, y) => {
      const u = x / 512, v = y / 512;
      return 0.3 + 0.5 * (0.6 * pnoise(u * 8, v * 5, 8, 71, 5) + 0.4 * pnoise(u * 13, v * 7, 13, 83, 7));
    }),
    // STORM — cumulus (the fingerprint): 5 DIVERSE clouds per 900 tile,
    // 170px margin (per-cell flip + jit 25 keeps neighbours apart). A cloud
    // is puffy OVERLAPPING DISCS with a FLAT BASE — a silhouette, not a
    // glow. Disc edges (2px AA) keep the reach exact, so the margin is
    // tight (reach = 0.45w + 1.05h + 4 <= 137 < 170).
    cumulus: () => {
      const S = 900, rng = mulberry32(137);
      const clouds = [];
      for (let i = 0; i < 5; i++) {
        const w = 110 + rng() * 60, h = 34 + rng() * 20;
        const cx = 170 + rng() * (S - 340), cy = 200 + rng() * (S - 400);
        const n = 3 + ((rng() * 3) | 0), lobes = [];
        for (let k = 0; k < n; k++) {
          const fx = k / (n - 1);
          lobes.push({ dx: (fx - 0.5) * w * 0.9, dy: (rng() - 0.5) * h * 0.3,
            r: h * (0.55 + 0.4 * Math.sin(Math.PI * fx)) * (0.9 + rng() * 0.2) });
        }
        clouds.push({ cx, cy, h, lobes, a: 0.75 + rng() * 0.15,
          reach: w * 0.45 + h * 1.1 + 4 });
      }
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        const over = (c, al) => {
          if (al <= 0.003) return;
          R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al);
          A = al + A * (1 - al);
        };
        for (const cl of clouds) {
          if (Math.abs(x - cl.cx) > cl.reach || Math.abs(y - cl.cy) > cl.reach) continue;
          let al = 0, top = 0;
          for (const l of cl.lobes) {
            const d = Math.hypot(x - (cl.cx + l.dx), y - (cl.cy + l.dy));
            if (d < l.r) { al = Math.max(al, cl.a); top = Math.max(top, cl.a * Math.max(0, 1 - (y - (cl.cy + l.dy)) / (l.r * 0.9))); }
            else if (d < l.r + 2) al = Math.max(al, cl.a * (1 - (d - l.r) / 2)); // 2px AA
          }
          if (al <= 0.004) continue;
          // flat base: the cloud floor cuts the lobes (a cumulus, not a blob)
          const base = cl.cy + cl.h * 0.38;
          if (y > base) {
            al *= Math.max(0, 1 - (y - base) / (cl.h * 0.28));
            if (al <= 0.004) continue;
          }
          let c = [0.58, 0.62, 0.75];                                   // slate cloud body
          c = [c[0] + 0.3 * top, c[1] + 0.3 * top, c[2] + 0.24 * top]; // lit top
          over(c, al);
        }
        return [R, G, B, A];
      });
    },
    // STORM — puddles (detail): 3 dark ellipses with a bright sky-reflection
    // rim, 80px margin (jit 15). Torus-safe by containment.
    puddles: () => {
      const S = 480, rng = mulberry32(149);
      const pud = [];
      for (let i = 0; i < 3; i++) {
        const rx = 26 + rng() * 40, ry = 10 + rng() * 15;
        pud.push({ x: 100 + rng() * (S - 200), y: 100 + rng() * (S - 200),
          rx, ry, m: rx * 1.3 + 4 }); // the rim ring runs to e=1.12 (m covers it)
      }
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        for (const p of pud) {
          if (Math.abs(x - p.x) > p.m || Math.abs(y - p.y) > p.m) continue;
          const e = Math.hypot((x - p.x) / p.rx, (y - p.y) / p.ry);
          if (e < 0.94) { R = 0.04; G = 0.05; B = 0.09; A = 1; }        // dark wet fill
          else if (e < 1.12) {                                          // bright rim
            const t = Math.exp(-((e - 1.03) * (e - 1.03)) / (2 * 0.045 * 0.045));
            R = 0.75 * t + R * (1 - t); G = 0.82 * t + G * (1 - t); B = 0.95 * t + B * (1 - t);
            A = Math.max(A, t);
          }
        }
        return [R, G, B, A];
      });
    },
    // SWAMP — muddy water mottle (anchor): 2-octave pnoise, brown-black.
    mudBlobs: () => canvasTile(512, [58, 60, 36], (x, y) => {
      const u = x / 512, v = y / 512;
      return 0.3 + 0.5 * (0.6 * pnoise(u * 5, v * 5, 5, 101) + 0.4 * pnoise(u * 11, v * 9, 11, 113, 9));
    }),
    // SWAMP — lily pads (the fingerprint, the DOMINANT ground object per
    // the AC directive): flat dark disc + wedge notch (a form the batch
    // hasn't had). R54 PLAYER CALL (device): "as I moved around the lillypad
    // background suddenly snaps into different positions… the flip is what
    // was happening, very visually jarring" — with 450-660px cells the frame
    // showed 4-5 different pad arrangements at once, and crossing a cell
    // boundary swapped a visible patch to its mirror image. The documented
    // fix (b44/vflip comments) is the OVERSIZED layer: one 2000px bake drawn
    // at s:4200 (≈3070 device px at phone bs) — taller than the 3008px frame
    // — so the screen holds ONE world cell: no in-frame arrangement swap, no
    // mirror re-roll within a frame, no vertical seam at all (the cell is
    // wider than the 1404px viewport too). Pads scaled to the bake.
    lilyPads: () => {
      const S = 2000, rng = mulberry32(151);
      const pads = [];
      const n = 9 + ((rng() * 4) | 0);
      for (let i = 0; i < n; i++) {
        const r = 55 + rng() * 90;
        pads.push({ x: 250 + rng() * (S - 500), y: 250 + rng() * (S - 500), r,
          notch: rng() * TAU, notchW: 0.45 + rng() * 0.3, rot: rng() * TAU, m: r + 4 });
      }
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        for (const p of pads) {
          if (Math.abs(x - p.x) > p.m || Math.abs(y - p.y) > p.m) continue;
          const d = Math.hypot(x - p.x, y - p.y);
          if (d > p.r + 2) continue;
          // the wedge notch (the pad's torn edge)
          let na = Math.atan2(y - p.y, x - p.x) - p.notch;
          na = ((na % TAU) + TAU) % TAU;
          if (na < p.notchW || na > TAU - p.notchW) continue;
          const edge = d > p.r - 2 ? (p.r - d + 2) / 4 : 1;
          let c = [0.24, 0.30, 0.17];                                   // muted green-brown
          const vein = Math.abs(Math.sin((Math.atan2(y - p.y, x - p.x) - p.rot) * 3)) < 0.06 && d < p.r * 0.85;
          c = vein ? [0.16, 0.21, 0.12] : [c[0] - 0.1 * (d / p.r), c[1] - 0.1 * (d / p.r), c[2] - 0.07 * (d / p.r)];
          const al = Math.min(0.95, edge);
          R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al);
          A = al + A * (1 - al);
        }
        return [R, G, B, A];
      });
    },
    // SWAMP — glow pools (detail, additive): the pools WHISPER — a faint
    // green fill + a bright rim ring. The firefly beat carries the glow.
    // 2 pools per 900 tile, 150px margin (jit 20).
    glowPool: () => {
      const S = 900, rng = mulberry32(163);
      const pools = [];
      for (let i = 0; i < 2; i++) {
        const rx = 48 + rng() * 34, ry = 22 + rng() * 18;
        pools.push({ x: 160 + rng() * (S - 320), y: 160 + rng() * (S - 320),
          rx, ry, m: rx * 1.3 + 4 }); // the rim ring runs to e~1.15 (m covers it)
      }
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        for (const p of pools) {
          if (Math.abs(x - p.x) > p.m || Math.abs(y - p.y) > p.m) continue;
          const e = Math.hypot((x - p.x) / p.rx, (y - p.y) / p.ry);
          if (e < 0.9) { R = 0.3; G = 0.6; B = 0.25; A = Math.max(A, 0.12); }
          else if (e < 1.3) {
            const t = Math.exp(-((e - 1.02) * (e - 1.02)) / (2 * 0.07 * 0.07));
            if (t > 0.004) { R = 0.55 * t; G = 0.85 * t; B = 0.35 * t; A = Math.max(A, t * 0.5); }
          }
        }
        return [R, G, B, A];
      });
    },
    // CRYSTAL — facet mottle (the anchor): pnoise QUANTISED to 4 flat
    // levels — angular flat facets with per-facet VALUE contrast (the AC's
    // "facets, not glow"; aperiodic noise, no grid). noflip: continuous
    // field. Baked at 900 so the facet edges stay hard at phone scale.
    facetMottle: () => {
      const LV = [[0.14, 0.09, 0.22], [0.21, 0.14, 0.32], [0.30, 0.20, 0.44], [0.41, 0.28, 0.57]];
      return objTile(900, (u, v) => {
        const n = 0.6 * pnoise(u * 5, v * 5, 5, 131) + 0.4 * pnoise(u * 11, v * 9, 11, 137, 9);
        const c = LV[Math.min(3, (n * 4) | 0)];
        return [c[0], c[1], c[2], 1];
      });
    },
    // CRYSTAL — veins (the fingerprint): 4 jagged bright veins per 900
    // tile — 3-4-seg random walks that BOUNCE off the 150px margin box
    // (containment keeps the torus exact), bright core + wide under-glow
    // (additive). Frost-fern bbox-skip recipe.
    crystalVeins: () => {
      const S = 900, rng = mulberry32(173), M = 150;
      const veins = [];
      for (let f = 0; f < 4; f++) {
        let x = M + rng() * (S - 2 * M), y = M + rng() * (S - 2 * M), ang = rng() * TAU;
        const nodes = [[x, y]];
        const nSeg = 3 + ((rng() * 2) | 0);
        for (let s = 0; s < nSeg; s++) {
          const len = 50 + rng() * 70;
          let x2 = x + Math.cos(ang) * len, y2 = y + Math.sin(ang) * len;
          if (x2 < M) x2 = 2 * M - x2; else if (x2 > S - M) x2 = 2 * (S - M) - x2;
          if (y2 < M) y2 = 2 * M - y2; else if (y2 > S - M) y2 = 2 * (S - M) - y2;
          ang = Math.atan2(y2 - y, x2 - x) + (rng() - 0.5) * 1.1;
          nodes.push([x2, y2]); x = x2; y = y2;
        }
        let mnx = 1e9, mxx = -1e9, mny = 1e9, mxy = -1e9;
        for (const [nx, ny] of nodes) {
          mnx = Math.min(mnx, nx - 14); mxx = Math.max(mxx, nx + 14);
          mny = Math.min(mny, ny - 14); mxy = Math.max(mxy, ny + 14);
        }
        veins.push({ nodes, mnx, mxx, mny, mxy });
      }
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        const over = (c, al) => {
          if (al <= 0.003) return;
          R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al);
          A = al + A * (1 - al);
        };
        for (const F of veins) {
          if (x < F.mnx || x > F.mxx || y < F.mny || y > F.mxy) continue;
          for (let i = 1; i < F.nodes.length; i++) {
            const [x0, y0] = F.nodes[i - 1], [x1, y1] = F.nodes[i];
            const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1;
            let t2 = ((x - x0) * dx + (y - y0) * dy) / L2;
            t2 = t2 < 0 ? 0 : t2 > 1 ? 1 : t2;
            const d = Math.hypot(x - (x0 + dx * t2), y - (y0 + dy * t2));
            if (d < 2.4) over([0.92, 0.82, 1.0], 0.9);
            else if (d < 10) over([0.55, 0.38, 0.85], 0.28 * (1 - (d - 2.4) / 7.6));
          }
          for (const [nx, ny] of F.nodes) {
            const d = Math.hypot(x - nx, y - ny);
            if (d < 3.2) over([0.95, 0.88, 1.0], 0.95);
            else if (d < 7) over([0.6, 0.45, 0.9], 0.3 * (1 - (d - 3.2) / 3.8));
          }
        }
        return [R, G, B, A];
      });
    },
    // CRYSTAL — geodes (detail): 3 small geodes per 480 tile — dark disc +
    // bright inner ring + a centre glint. 80px margin (jit 15).
    geodeDots: () => {
      const S = 480, rng = mulberry32(181);
      const ge = [];
      for (let i = 0; i < 3; i++)
        ge.push({ x: 85 + rng() * (S - 170), y: 85 + rng() * (S - 170), r: 17 + rng() * 13 });
      for (const p of ge) p.m = p.r + 4;
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        for (const p of ge) {
          if (Math.abs(x - p.x) > p.m || Math.abs(y - p.y) > p.m) continue;
          const d = Math.hypot(x - p.x, y - p.y);
          if (d < p.r * 0.72) { R = 0.10; G = 0.06; B = 0.16; A = 1; }      // dark rock
          else if (d < p.r) {                                               // bright crystal ring
            const t = Math.exp(-((d - p.r * 0.86) * (d - p.r * 0.86)) / (2 * 1.6 * 1.6));
            R = 0.78 * t + R * (1 - t); G = 0.58 * t + G * (1 - t); B = 0.98 * t + B * (1 - t);
            A = Math.max(A, 0.35 + 0.6 * t);
          }
        }
        return [R, G, B, A];
      });
    },
    // MECHA — plate brick bond (the anchor). R59.16 (AC FAIL on the tiling
    // floor): v1's even plate lattice — straight seams at regular spacing,
    // rivets at every intersection — let the eye lock a 900px grid ("metal
    // plate is not on the R44 exemption list"). Now a running BRICK BOND:
    // the horizontal COURSES stay (full-width, that's a wall), but the
    // vertical JOINTS are per course — 2-3 hashed joints each, odd courses
    // staggered ~half a plate — so no seam runs straight down the tile and
    // no two intersections share a column. The wrap plate (across the x
    // tile seam) is ONE cell (index m), so the tone is torus-exact with no
    // mask seam needed at the boundary.
    plateGrid: () => {
      const S = 900, rng = mulberry32(191);
      const nY = 1 + ((rng() * 2) | 0);
      const ys = [];
      for (let i = 0; i < nY; i++) ys.push(S * (0.18 + 0.64 * (i / nY) + (rng() - 0.5) * 0.3 / nY));
      // R59.19 (QA deep pass): the 0-course goes in BEFORE the sort. The
      // rivet loop maps band k to [ys[k], ys[(k+1) % nBands]] and the draw's
      // j = cellIdx(y, ys) - 1 counts courses BELOW y — the two agree only
      // when the 0-course sits at index 0. With 0 pushed after the sort it
      // sat at the END, and every vertical-joint rivet landed on the
      // NEIGHBOURING band's joints: orphan rivets on open plates, seams
      // without rivets (verified against seed 191: nY=1, ys=[220.8, 0]).
      ys.push(0); ys.sort((a, b) => a - b);
      const nBands = ys.length;
      // per-course joints: hashed spacing, half-plate stagger per course parity
      const joints = [];
      for (let j = 0; j < nBands; j++) {
        const m = 2 + ((rng() * 2) | 0);
        const off = (j % 2) * (S / (2 * m)) + (rng() - 0.5) * 0.2 * S / m;
        const arr = [];
        for (let i = 0; i < m; i++) arr.push(((i + 0.5) * S / m + off + (rng() - 0.5) * 0.3 * S / m) % S);
        arr.sort((a, b) => a - b);
        joints.push(arr);
      }
      // rivets (pre-stamped lookup; QA timing #5: 20 per-pixel torus checks
      // × 810k px was the mecha hitch — a 9×9 stamp per rivet is cheap)
      const rivX = (off, n) => Array.from({ length: n }, (_, i) => (i * S / n + off) % S);
      const riv = new Float32Array(S * S); // 0 = none, 1 = dark rim, 2 = head
      const stampRiv = (rx, ry) => {
        for (let oy = -4; oy <= 4; oy++) for (let ox = -4; ox <= 4; ox++) {
          const d = Math.hypot(ox, oy);
          if (d > 3.6) continue;
          const px = ((rx + ox) % S + S) % S, py = ((ry + oy) % S + S) % S;
          riv[py * S + px] = d < 2.6 ? 2 : 1;
        }
      };
      for (let k = 0; k < ys.length; k++)
        for (const rx of rivX(rng() * 90, 10)) stampRiv(Math.round(rx), Math.round(ys[k]));
      for (let j = 0; j < nBands; j++) {
        const y0 = ys[j];
        let y1 = ys[(j + 1) % nBands]; if (y1 <= y0) y1 += S;
        const len = y1 - y0;
        for (const cx of joints[j]) {
          const n = Math.max(2, Math.round(len / 110));
          for (let i = 0; i < n; i++) stampRiv(Math.round(cx), Math.round((y0 + (i + 0.5) * len / n) % S));
        }
      }
      // torus-consistent cell index: the wrap plate (last joint → 0 → first
      // joint) is ONE plate, so it takes ONE index (m) on both sides of the
      // tile seam — the tone is continuous across the boundary, no weld seam.
      const cellIdx = (v, cuts) => {
        const m = cuts.length;
        let i = 0; for (const c of cuts) if (v > c) i++;
        return m > 0 && i === 0 ? m : i;
      };
      return objTile(S, (u, v, x, y) => {
        // ys includes the 0 course, so cellIdx(y, ys) is 1..nBands — the
        // joints array is 0-based, band k sits between course k and k+1.
        const j = cellIdx(y, ys) - 1, i = cellIdx(x, joints[j]);
        const seed = j * 73 + i * 151;
        const shade = 0.86 + 0.28 * hash2(seed, 7, 211);
        const brush = 0.94 + 0.12 * pnoise(u * 3, v * 3, 3, 223);
        let R = 0.17 * shade * brush, G = 0.16 * shade * brush, B = 0.15 * shade * brush, A = 1;
        // seams: dark gap + a bright bevel on one side
        for (const c of joints[j]) {
          let d = Math.abs(x - c); if (d > S / 2) d = S - d;
          if (d < 2.2) { R = 0.05; G = 0.05; B = 0.06; A = 1; }
          else if (d < 3.6 && (x > c || x < c - S / 2)) { R = 0.42; G = 0.40; B = 0.36; A = 1; }
        }
        for (const c of ys) {
          let d = Math.abs(y - c); if (d > S / 2) d = S - d;
          if (d < 2.2) { R = 0.05; G = 0.05; B = 0.06; A = 1; }
          else if (d < 3.6 && (y > c || y < c - S / 2)) { R = 0.42; G = 0.40; B = 0.36; A = 1; }
        }
        // rivets along the seams (pre-stamped; torus-even so the row is seamless)
        const rv = riv[y * S + x];
        if (rv === 2) { R = 0.38; G = 0.35; B = 0.30; A = 1; }
        else if (rv === 1) { R = 0.10; G = 0.09; B = 0.08; A = Math.max(A, 0.8); }
        return [R, G, B, A];
      });
    },
    // MECHA — pipes (the fingerprint): 1 horizontal + 1 vertical pipe per
    // 900 tile — bands with flange rings at regular spacing (natural-
    // repetition class), 170px margin keeps both ends off the seams
    // (jit 18).
    pipes: () => {
      const S = 900, rng = mulberry32(197), M = 170;
      const mk = (horiz) => {
        const len = 220 + rng() * 160;
        const p0 = M + rng() * (S - 2 * M - len);
        const c = M + rng() * (S - 2 * M);
        return { horiz, p0, p1: p0 + len, c, hw: 12 + rng() * 6 };
      };
      const pipes = [mk(true), mk(false)];
      for (const p of pipes) {
        p.mnx = p.horiz ? p.p0 - 10 : p.c - p.hw - 12;
        p.mxx = p.horiz ? p.p1 + 10 : p.c + p.hw + 12;
        p.mny = p.horiz ? p.c - p.hw - 12 : p.p0 - 10;
        p.mxy = p.horiz ? p.c + p.hw + 12 : p.p1 + 10;
      }
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        const over = (c, al) => {
          if (al <= 0.003) return;
          R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al);
          A = al + A * (1 - al);
        };
        for (const p of pipes) {
          if (x < p.mnx || x > p.mxx || y < p.mny || y > p.mxy) continue;
          const along = p.horiz ? x : y, across = p.horiz ? y : x;
          const d = Math.abs(across - p.c);
          const inLen = along > p.p0 && along < p.p1;
          if (!inLen) continue;
          // flange rings every ~48px (the natural-repetition class)
          const ft = ((along - p.p0) % 48 + 48) % 48;
          const inFl = ft < 9 || ft > 39;
          if (d < p.hw + (inFl ? 6 : 0)) {
            let c = inFl ? [0.13, 0.13, 0.16] : [0.24, 0.24, 0.28]; // steel
            const hi = Math.abs(across - (p.c - p.hw * 0.45));
            if (hi < 2.5) c = inFl ? [0.42, 0.42, 0.50] : [0.45, 0.46, 0.54]; // lit top
            over(c, 1);
          }
          // end caps: a thick flange at each end
          for (const cap of [p.p0, p.p1]) {
            if (Math.abs(along - cap) < 8 && d < p.hw + 8) over([0.11, 0.11, 0.14], 1);
          }
        }
        return [R, G, B, A];
      });
    },
    // MECHA — oil + rust (detail, source-over): 3 dark mottled stains +
    // 2 rust streaks, 90px margin (containment = torus-safe). The
    // inkwell-wash class (passed at 640px with noflip).
    oilStains: () => {
      const S = 640, rng = mulberry32(211), M = 90;
      const stains = [];
      for (let i = 0; i < 3; i++) {
        const r0 = 26 + rng() * 18; // keep the full gaussian reach inside the margin
        const reach = r0 * 3.6 + 8;
        const cx = reach + 6 + rng() * (S - 2 * (reach + 6)), cy = reach + 6 + rng() * (S - 2 * (reach + 6));
        const lobes = [];
        for (let k = 0; k < 3; k++)
          lobes.push({ dx: (rng() - 0.5) * r0, dy: (rng() - 0.5) * r0 * 0.6, r: r0 * (0.5 + rng() * 0.35) });
        stains.push({ cx, cy, lobes, a: 0.45 + rng() * 0.25, m: reach });
      }
      const streaks = [];
      for (let i = 0; i < 2; i++) {
        const x0 = M + rng() * (S - 2 * M), y0 = M + rng() * (S - 2 * M);
        const ang = rng() * TAU;
        let x1 = x0 + Math.cos(ang) * 110, y1 = y0 + Math.sin(ang) * 110;
        x1 = Math.max(M, Math.min(S - M, x1)); y1 = Math.max(M, Math.min(S - M, y1));
        streaks.push({ x0, y0, x1, y1, w: 3 + rng() * 4,
          mnx: Math.min(x0, x1) - 12, mxx: Math.max(x0, x1) + 12,
          mny: Math.min(y0, y1) - 12, mxy: Math.max(y0, y1) + 12 });
      }
      return objTile(S, (u, v, x, y) => {
        let R = 0, G = 0, B = 0, A = 0;
        const over = (c, al) => {
          if (al <= 0.003) return;
          R = c[0] * al + R * (1 - al); G = c[1] * al + G * (1 - al); B = c[2] * al + B * (1 - al);
          A = al + A * (1 - al);
        };
        for (const s of stains) {
          if (Math.abs(x - s.cx) > s.m || Math.abs(y - s.cy) > s.m) continue;
          let t = 0;
          for (const l of s.lobes) {
            const dx = (x - (s.cx + l.dx)) / (l.r * 1.2), dy = (y - (s.cy + l.dy)) / l.r;
            t = Math.max(t, s.a * Math.exp(-(dx * dx + dy * dy) / 2));
          }
          if (t > 0.01) over([0.03, 0.03, 0.04], Math.min(1, t * 1.4));
        }
        for (const s of streaks) {
          if (x < s.mnx || x > s.mxx || y < s.mny || y > s.mxy) continue;
          const dx = s.x1 - s.x0, dy = s.y1 - s.y0, L2 = dx * dx + dy * dy || 1;
          let t = ((x - s.x0) * dx + (y - s.y0) * dy) / L2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const d = Math.hypot(x - (s.x0 + dx * t), y - (s.y0 + dy * t));
          if (d < s.w) over([0.54, 0.29, 0.16], 0.7);
          else if (d < s.w + 3) over([0.54, 0.29, 0.16], 0.25);
        }
        return [R, G, B, A];
      });
    },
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
    this.tiles = null; // ground-structure bake THUNKS (R44/QA-B1: per-tile lazy)
    this._tileCache = null; // materialized canvases, per tile name
    this.shadowOk = 'shadowBlur' in this.ctx; // b45 bloom: silhouette shadow-bloom capability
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
    // b59.170: the surface freeze — once the walk ends the frame is a still
    // image (the name screen loads over it), so the background clock stops
    // too: nothing breathes, pulses or drifts after the freeze.
    const surfFreeze = (g.mode === 'surfacing' && g.surfacing && g.surfacing.frozen)
      || (g.mode === 'gameover' && g.surfaced);
    if (!surfFreeze) this.bgTime += dt;
    // The world you're in (R39); neon = the reference skin (R48: shape {} =
    // every default geometry except the Warden swap). On the surface the
    // skin stays the LAST world's — the bodies walk out in their final form.
    this.skin = SKINS[g.theme] || NEON_SKIN;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // b59.170: THE SURFACE — a new, pleasant world outside the depths. A
    // dedicated cinematic pass (sky + sun + field + the bodies walking in),
    // drawn INSTEAD of the arena. It runs while mode==='surfacing' and keeps
    // holding the frozen frame behind the game-over DOM once the run ends.
    if (g.mode === 'surfacing' || (g.mode === 'gameover' && g.surfaced)) {
      this.drawSurfaceScene(g, W, H);
      return;
    }

    // b59.33 (PLAYER CALL): with Simulacrum the screen centers on the
    // MIDPOINT of the pair — the middle of the gap — not on one body. The two
    // are equally real, so neither is "the" player the view follows; each sits
    // equidistant either side of centre. The offset eases (not snaps) so the
    // echo's spawn/death doesn't lurch the view, and with no echo it returns
    // to the single body (simCam → 0).
    const simGap = (g.player.echo && g.player.echo.alive) ? CFG.deep.simulacrum.offset / 2 : 0;
    this.simCam = (this.simCam || 0) + (simGap - (this.simCam || 0)) * Math.min(1, dt * 10);
    if (Math.abs(this.simCam - simGap) < 0.05) this.simCam = simGap; // settle
    const camX = g.player.x + this.simCam, camY = g.player.y;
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

    // THE FOUNDRY SLAMS (b59.27): the crack is the VERB — a tear IN the
    // b59.22 floor, drawn under every entity (it is the floor). A dark
    // jagged gap (the floor's own absence) rimmed in hot metal — white-
    // hot core fading to orange, the mecha threat channel. NO hazard red:
    // hazard red stays the charge line's colour; the at-a-glance split is
    // dark-gap-with-hot-rim (a hole in the floor) vs bright-flat-red-band
    // (light on the floor). The ghost (stompLift) wears only the dim dark
    // fracture — no glow: the moment it glows before impact it's a second
    // red line and the charge-line split dies.
    // b59.28 (FE act): THE GLACIER RINGS — where an ice shard dies, the
    // floor REMEMBERS: a frost patch that drags your feet (the sim's slow
    // zone, no damage). A pale ice pool: soft fill + a bright rim that
    // snaps in and melts out over the patch's life. The read is "ice",
    // never hazard red (red is the Warden's, always).
    if (g.chillZones) for (const z of g.chillZones) {
      if (!vis(z.x, z.y)) continue;
      const k = z.age / z.life; // 0 → 1 over the life
      const a = Math.min(1, (1 - k) / 0.15) * Math.min(1, k / 0.12); // snap in, melt out
      const zx = sx(z.x), zy = sy(z.y);
      ctx.fillStyle = withAlpha('#bfe8ff', 0.10 * a + 0.04);
      ctx.beginPath(); ctx.arc(zx, zy, z.r * S, 0, TAU); ctx.fill();
      ctx.strokeStyle = withAlpha('#e8f7ff', 0.25 * a + 0.08);
      ctx.lineWidth = Math.max(1, 2 * S);
      ctx.beginPath(); ctx.arc(zx, zy, z.r * S, 0, TAU); ctx.stroke();
    }
    {
      // b59.27 (QA MINOR-2): the tear can't run past the room's wall —
      // the rim occludes it, like the wall occludes everything else
      const clip = g.arena || null;
      const stompB = g.enemies.find((e) => e.boss && e.state === 'stompLift');
      if (stompB) {
        this.drawCrack(stompB.stompX, stompB.stompY, stompB.stompAng, stompB.stompJag, sx, sy, 0, true, clip);
        // b59.179: the ghost is the WHOLE L from frame one (both legs —
        // the fairness invariant covers the second arm too).
        if (stompB.stompJag2) this.drawCrack(stompB.stompX, stompB.stompY, stompB.stompAng2, stompB.stompJag2, sx, sy, 0, true, clip);
        // b59.78 (device: "the foundry warden skill is badly telegraphed"):
        // the ghost was a DARK fracture on a dark floor — invisible on the
        // phone. The landing point now wears a PULSING molten marker (the
        // mecha threat channel — white-hot core, orange rim; NOT hazard
        // red, so the charge-line split the b59.27 grammar demands still
        // holds): the line says where the tear RUNS, the dot says where
        // to NOT BE, and both charge up as the lift winds down.
        const lift = CFG.warden.acts.stomp.lift;
        const u = 1 - Math.max(0, stompB.stateT) / lift; // 0 → 1 over the lift
        const px = sx(stompB.stompX), py = sy(stompB.stompY);
        const mr = (30 + 8 * Math.sin(this.bgTime * 14)) * S * (0.75 + 0.35 * u);
        ctx.strokeStyle = withAlpha('#ff7a1a', 0.45 + 0.45 * u);
        ctx.lineWidth = Math.max(2, 4 * S);
        ctx.beginPath(); ctx.arc(px, py, mr, 0, TAU); ctx.stroke();
        ctx.fillStyle = withAlpha('#fff0d2', 0.25 + 0.45 * u);
        ctx.beginPath(); ctx.arc(px, py, Math.max(3, 7 * S), 0, TAU); ctx.fill();
      }
      if (g.cracks) for (const c of g.cracks) {
        const hot = c.age < c.life;
        // k = the heat: 1 while hot, fading to 0 over the cool as the
        // foundry re-pours its floor (the hiss is the ear version of this)
        const coolK = hot ? 1 : Math.max(0, 1 - (c.age - c.life) / c.cool);
        this.drawCrack(c.x, c.y, c.ang, c.jag, sx, sy, hot ? 1 : coolK * 0.85, false, clip);
        // b59.179: the L's second leg — the same heat (a saw-crack lingers
        // as the dim rail while the teeth ride, the filter keeps it alive).
        if (c.jag2) this.drawCrack(c.x, c.y, c.ang2, c.jag2, sx, sy, hot ? 1 : coolK * 0.85, false, clip);
        // b59.179 (device: "HUGE circular saw blades, not little spiky
        // balls"): the teeth are a real circular-saw BLADE — a toothed
        // disc (14 trapezoid teeth, the tooth corners AT r so the drawn
        // disc IS the sim's bite circle, 1:1), a dark steel body with a
        // bright ground edge, a hub with its bolt circle. The tooth
        // corners never overshoot r (the old ball's 1.25r spikes were the
        // "spiky ball"). Riding the L rail; the streak marks the travel.
        if (c.saws) for (const s of c.saws) {
          if (!vis(s.x, s.y)) continue;
          const x = sx(s.x), y = sy(s.y);
          const r = Math.max(4, CFG.warden.acts.stomp.saws.r * S);
          const spin = this.bgTime * 5 + s.u * 0.008;
          // the travel streak (behind the direction of motion)
          ctx.strokeStyle = withAlpha('#ff9a3a', 0.4);
          ctx.lineWidth = Math.max(1, 3 * S);
          ctx.beginPath();
          ctx.moveTo(x - s.dx * r * 1.9, y - s.dy * r * 1.9);
          ctx.lineTo(x - s.dx * r * 0.5, y - s.dy * r * 0.5);
          ctx.stroke();
          // the blade: tooth corner at r, valley at 0.82r — a saw, not a gear
          const N = 14;
          ctx.beginPath();
          for (let k = 0; k < N; k++) {
            const a0 = spin + k * TAU / N;
            const X0 = x + Math.cos(a0) * r, Y0 = y + Math.sin(a0) * r;
            const a1 = a0 + TAU / N;
            const X1 = x + Math.cos(a1) * r * 0.82, Y1 = y + Math.sin(a1) * r * 0.82;
            if (k === 0) ctx.moveTo(X0, Y0); else ctx.lineTo(X0, Y0);
            ctx.lineTo(X1, Y1);
          }
          ctx.closePath();
          ctx.fillStyle = 'rgba(46, 42, 40, 0.95)';
          ctx.fill();
          ctx.strokeStyle = withAlpha('#e9dcc6', 0.9);
          ctx.lineWidth = Math.max(1, 2 * S);
          ctx.stroke();
          // hub + bolt circle (spins with the blade)
          ctx.fillStyle = 'rgba(22, 18, 16, 0.92)';
          ctx.beginPath(); ctx.arc(x, y, r * 0.34, 0, TAU); ctx.fill();
          ctx.strokeStyle = withAlpha('#ff9a3a', 0.55);
          ctx.lineWidth = Math.max(1, 1.6 * S);
          for (let k = 0; k < 5; k++) {
            const a = spin + k * TAU / 5;
            ctx.beginPath();
            ctx.arc(x + Math.cos(a) * r * 0.2, y + Math.sin(a) * r * 0.2, Math.max(0.8, r * 0.055), 0, TAU);
            ctx.stroke();
          }
          ctx.fillStyle = withAlpha('#ff7a1a', 0.9);
          ctx.beginPath(); ctx.arc(x, y, r * 0.12, 0, TAU); ctx.fill();
        }
      }
    }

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
        // b59.169 (player: "the same as current motes but red, make sure
        // visible on all background colours"): the RED MOTE wears the
        // world's own pickup shape in the campaign's red, with a white-hot
        // heart — the red alone sits in the hazard/danger channel the HP
        // bar owns, so the heart lifts it off every ground (ember's ember,
        // candy's dots, the neon glow). The standing ring (the R56 dot-ground
        // rule) rides along wherever the world already needs one.
        const redMote = !!m.hp;
        if (pk.object) {
          // B42 solid pickup: a warm "want" OBJECT + a whisper of rim light
          // (a solid world may borrow a little glow — never a halo). A
          // solid object is smaller than a glow halo for the same radius,
          // so ×1.8 keeps the "want" target at the glow worlds' visual size
          // (probe: without it candy's pickup failed the +40 floor, 35.5).
          const col = redMote ? '#ff5252' : (this.skin.mote || '#b6ff9e');
          const r = Math.max(m.radius * S * 1.8, 2.2);            // CSS px (probe-verified)
          this.glow(x, y, (r * 2.2) / S, col, 0.15);             // rim light (glow scales by S internally)
          this.drawPickupObject(ctx, x, y, r, pk, col);
          if (redMote) this.core(x, y, Math.max(r * 0.4, 1.2), '#ffffff'); // the white-hot heart
          if (redMote || pk.ring) { // R56 AC fold: in candy (confetti) and starlight (starfield) the GROUND is a field of dots at pickup size and colour — the staged pickup can't escape it by hue or size. A standing ring (the background is dots/stars, never a ring) makes the "want" target legible in one breath. Same radius as the relight ring so the two read as one grammar. b59.169: the red mote wears it there too.
            const pulse = 0.55 + 0.45 * Math.sin(this.bgTime * 3 + m.bob);
            ctx.globalCompositeOperation = 'lighter';
            ctx.strokeStyle = withAlpha(mixHex(col, '#ffffff', 0.5), 0.42 * pulse);
            ctx.lineWidth = Math.max(1, 1.3 * S);
            ctx.beginPath(); ctx.arc(x, y, (m.radius + 6) * S, 0, TAU); ctx.stroke();
            ctx.globalCompositeOperation = 'source-over';
          }
        } else {
          const col = redMote ? '#ff5252' : moteC;
          this.glow(x, y, m.radius * 3 * pickHalo, col, 0.3);
          // R59.17 (device, the clarification): "I didn't want a bigger halo
          // or light, I wanted the actual mote bigger." The mote IS the solid
          // core. The core now tracks the mote's REAL radius (m.radius) as a
          // fraction — the dot scales with the mote instead of sitting at a
          // constant 2px (exactly why R59.4's sim-radius bump 4→6 grew the
          // halo but never the dot). Default 0.35 keeps the other glow worlds
          // ~unchanged (6×0.35 = 2.1px); neon sets a big coreFrac so the dot
          // reads as a MOTE, not a spark. The halo stays at pickHalo baseline
          // — light is not the fix.
          const coreR = m.radius * (pk.coreFrac ?? 0.35);
          this.core(x, y, redMote ? coreR * 1.5 : coreR, col);
          if (redMote) {
            this.core(x, y, Math.max(coreR * 0.6, 1.7), '#ffffff'); // the white-hot heart (EMBER-verified: sub-pixel hearts wash out on the orange ground)
            // the standing ring — the R56 dot-ground legibility rule, worn
            // on EVERY ground: a white rim reads on ember's orange, neon's
            // glow and candy's dots alike (the mote's red alone doesn't).
            const pulse = 0.7 + 0.3 * Math.sin(this.bgTime * 3 + m.bob);
            ctx.globalCompositeOperation = 'lighter';
            ctx.strokeStyle = withAlpha('#ffffff', 0.55 * pulse);
            ctx.lineWidth = Math.max(1, 1.3 * S);
            ctx.beginPath(); ctx.arc(x, y, (m.radius + 6) * S, 0, TAU); ctx.stroke();
            ctx.globalCompositeOperation = 'source-over';
          }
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
      if (pshpP.form) {
        // b51: the world's FORM on your shot (player directive: glowing balls
        // are not the world). A solid in the world's material, in the
        // world's cut of your light, flying with a motion streak.
        // b57 (device): r*4 made the base shot (r=5 → 20) read BIGGER than
        // the player's head (14) — "the character and enemies were very small
        // while my projectiles were huge". r*2.8 (→14) keeps the form solid
        // and legible but under the player; Heavy Shot (r up to ~20) still
        // grows big, which is its whole fantasy.
        this.drawProjForm(pshpP.form, x, y, ang, Math.max(r * 2.8, 4.5) * (p.crit ? 1.18 : 1), projC);
        continue;
      }
      const gs = glowSprite(projC || p.color);
      // b59.119 (device: the stacked homing bolts read as ONE huge glowy
      // blob in the glow worlds — the additive light of N full-weight
      // glows sums into a mass): RENDER-ONLY — the seeker bolt carries
      // HALF the visual weight of a gun bolt (its b59.117 half damage,
      // now also half the visual mass): tighter glow reach (6.8r → 4.8r),
      // lower additive alpha (0.95 → 0.6), a smaller white core. The bolt
      // is a small dart; a swarm of darts sums to a swarm, not a blob.
      // Behaviour (homing, speed, damage, spread) is untouched — the
      // player vetoed behaviour changes for appearance's sake.
      const sk = !!p.seeker;
      const glowR = sk ? 2.4 : 3.4, glowA = sk ? 0.6 : 0.95;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = glowA;
      ctx.translate(x, y); ctx.rotate(ang); ctx.scale(1.8 * stretchM, 0.85 * wideM);
      ctx.drawImage(gs, -r * glowR, -r * glowR, r * glowR * 2, r * glowR * 2);
      ctx.restore();
      // World-unit radius: core() scales by ss internally — passing the
      // pre-scaled r shrank the core to r·S² on phones (QA R41).
      this.core(x, y, p.radius * (p.crit ? 1.15 : sk ? 0.75 : 0.9), '#ffffff');
    }

    // Enemy projectiles — soft puffs (theirs: slow, soft, dark centre).
    // b59.23: the Warden's radials are the only enemy shots — the deflected
    // "yours" colour flip (R59.11) retires with the spitter's shot.
    for (const p of g.enemyProjectiles) {
      if (!vis(p.x, p.y)) continue;
      const x = sx(p.x), y = sy(p.y);
      const r = p.radius;
      const pc = p.color;
      if (p.spore) {
        // b59.28 (FE act + AC): THE HERON DROPS THE BOG-SPORE — a HEAVY,
        // SLOW, WET mass in the heron's own pale gray. AC (convergence): the
        // pale fill over the olive bog was a small VALUE step and read as a
        // glow/haze that merged with a brown husk beside it — the classic
        // "soft thing that dissolves into the field" failure. Fix is a HARD
        // value step: a deepened solid body (clear step against the olive),
        // a THICK dark rim (the silhouette holds at phone scale), a wet mid
        // core, a heavy low base (weight), a soft dark weight-shadow under
        // it (anchors it as a solid mass, not a floating glow), and a touch
        // more size. The heron's pale survives as the top highlight — the
        // bird's identity. Matte, no additive glow: a heavy thing, not a spark.
        // Bright pale body (the heron's own value — a HARD bright step
        // against the mid-olive bog) + a THICK dark rim and base that carry
        // the "solid object, not a glow" read, + a ground shadow to anchor
        // it. The pale body is the bird's identity; the dark structure is
        // the weight.
        const sporeBody = mixHex(pc, '#000000', 0.06);
        const sporeEdge = mixHex(pc, '#000000', 0.72); // AC r2 polish: rim a touch darker — sell "heavy mass", not "pale pearl", in the static frame
        const sporeHi = mixHex(pc, '#ffffff', 0.4);
        // b59.67 (device: "I don't need to know the target, I just need to
        // SEE the projectile"): the body grows r*1.4 → r*2.1 (a ~6px dot at
        // phone scale crawling at ~70px/s was a smudge — the HITBOX stays
        // 11, so you now see it well before it can touch you), and a matte
        // wet smear carries the last 0.16s of its path behind it — the
        // crawl from the heron to your last spot is trackable. No target
        // marker (player-rejected the lock ring): the spore itself is the
        // read, in the heron's own pale (the bird's identity).
        const sr = r * 2.1 * S;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.strokeStyle = withAlpha(sporeEdge, 0.4);
        ctx.lineWidth = Math.max(1.5, sr * 0.8);
        ctx.beginPath();
        ctx.moveTo(sx(p.x - p.vx * 0.16), sy(p.y - p.vy * 0.16));
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.restore();
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = 'rgba(16,20,16,0.32)';
        ctx.beginPath(); ctx.ellipse(x, y + sr * 0.6, sr * 1.05, sr * 0.5, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = withAlpha(sporeBody, 0.99);
        ctx.beginPath(); ctx.arc(x, y, sr, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(70,78,90,0.5)';
        ctx.beginPath(); ctx.arc(x, y + sr * 0.14, sr * 0.6, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(16,22,26,0.55)';
        ctx.beginPath(); ctx.ellipse(x, y + sr * 0.6, sr * 0.82, sr * 0.34, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = withAlpha(sporeHi, 0.65);
        ctx.beginPath(); ctx.arc(x - sr * 0.32, y - sr * 0.38, sr * 0.36, 0, TAU); ctx.fill();
        ctx.strokeStyle = withAlpha(sporeEdge, 0.95);
        ctx.lineWidth = Math.max(1.5, 3 * S);
        ctx.beginPath(); ctx.arc(x, y, sr, 0, TAU); ctx.stroke();
        continue;
      }
      if (p.pursuit) {
        // b59.41 (the room-verbs): THE HUNTERS — the cave's eyes. A hard
        // red body with a dark pupil (an EYE, not a bullet — it has
        // intent), a hot halo, and a short motion TRAIL: the trail shows
        // where it's been, so the turn is readable before it arrives.
        const pr = Math.max(3.5, r * S);
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = withAlpha(pc, 0.35);
        ctx.lineWidth = Math.max(1.5, pr * 0.7);
        ctx.beginPath();
        ctx.moveTo(sx(p.x - p.vx * 0.14), sy(p.y - p.vy * 0.14));
        ctx.lineTo(x, y);
        ctx.stroke();
        this.glow(x, y, pr * 3.2, pc, 0.9);
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = withAlpha(pc, 0.92);
        ctx.beginPath(); ctx.arc(x, y, pr, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(28,0,10,0.85)';
        ctx.beginPath(); ctx.arc(x, y, pr * 0.52, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath(); ctx.arc(x - pr * 0.22, y - pr * 0.28, pr * 0.2, 0, TAU); ctx.fill();
        continue;
      }
      if (p.gaze) {
        // THE IDOL'S BOLT (b59.46 device fold: "I didn't see any
        // projectile"). The old draw was the default enemy puff — r·0.9·S
        // ≈ 3px of soft gold at 520 px/s, invisible at phone scale. Now:
        // a GREEN dart (the Gorgon's snakes, not the player's gold arrows),
        // stretched along its flight with a streaked tail and a white-hot
        // head — a bolt you can track. The dark rim is the value step.
        const ba = Math.atan2(p.vy, p.vx);
        const L = 22 * S, W = 4 * S;
        ctx.strokeStyle = withAlpha('#9fe8a8', 0.4);
        ctx.lineWidth = Math.max(1, W * 0.7);
        ctx.beginPath();
        ctx.moveTo(x - Math.cos(ba) * L * 2.4, y - Math.sin(ba) * L * 2.4);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(ba);
        ctx.fillStyle = withAlpha('#0a140a', 0.9);
        ctx.beginPath(); ctx.ellipse(0, 0, L, W * 1.9, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = withAlpha('#9fe8a8', 0.95);
        ctx.beginPath(); ctx.ellipse(0, 0, L * 0.82, W, 0, 0, TAU); ctx.fill();
        ctx.restore();
        this.core(x, y, W * 0.9, '#ffffff');
        continue;
      }
      this.glow(x, y, r * 3.2, pc, 0.85);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = withAlpha(pc, 0.55);
      ctx.beginPath(); ctx.arc(x, y, r * 0.9 * S, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(20,0,22,0.6)';
      ctx.beginPath(); ctx.arc(x, y, r * 0.45 * S, 0, TAU); ctx.fill();
    }

    // b59.136 Seismic/Faultline: the crack line left by the dash's wave —
    // a jagged dark tear with a warm rim (the foundry-crack grammar: dark
    // gap + white-hot edge), fading as it heals. A line YOU placed, so it
    // carries the player's warm tint, not a hazard red.
    if (g.dashFaults) for (const f of g.dashFaults) {
      const fx0 = sx(f.x - Math.cos(f.ang) * CFG.seismic.fault.len / 2), fy0 = sy(f.y - Math.sin(f.ang) * CFG.seismic.fault.len / 2);
      const fx1 = sx(f.x + Math.cos(f.ang) * CFG.seismic.fault.len / 2), fy1 = sy(f.y + Math.sin(f.ang) * CFG.seismic.fault.len / 2);
      if (!vis(f.x, f.y)) continue; // b59.144: cull in world space (fault centre)
      const a = Math.min(1, f.t / 0.5); // heal out over the last half second
      ctx.save();
      ctx.translate((fx0 + fx1) / 2, (fy0 + fy1) / 2);
      ctx.rotate(Math.atan2(fy1 - fy0, fx1 - fx0));
      const L = Math.hypot(fx1 - fx0, fy1 - fy0) / 2;
      // a deterministic zigzag (the crack is a NATURAL break, not a ruler line)
      const jags = [[-L, 0], [-L * 0.6, -5 * S], [-L * 0.25, 4 * S], [0, 0], [L * 0.3, -4 * S], [L * 0.65, 5 * S], [L, 0]];
      ctx.strokeStyle = withAlpha('#14141c', 0.75 * a);
      ctx.lineWidth = Math.max(2, 5 * S);
      ctx.beginPath(); ctx.moveTo(jags[0][0], jags[0][1]);
      for (let i = 1; i < jags.length; i++) ctx.lineTo(jags[i][0], jags[i][1]);
      ctx.stroke();
      ctx.strokeStyle = withAlpha('#e8b070', 0.5 * a);
      ctx.lineWidth = Math.max(1, 2 * S);
      ctx.stroke();
      ctx.restore();
    }
    // b59.149 (player, on the AC's P0 — "it shouldn't be pre-burnt and
    // charred, it should be BURNING — particles, bright red and thick,
    // showing the exact full area of damage; a deep card, dramatic"): the
    // ribbon IS the damage band (2× halfW, the exact bite area).
    // b59.149b/c (device): no outline ring; the band is ONE capsule
    // filled with a gradient ACROSS its width (red rim → orange → amber →
    // white-hot core; the thin seam line is gone — the white is the
    // gradient's own centre). b59.149e–i (device): the outer glow layer is
    // gone and nothing re-added (149h's transparent-edge experiments
    // "made the whole thing disappear" / "the mass isn't back" — reverted
    // to the solid shot-8 rim). Flickering (alive, not a scratch), cooling
    // out over its last 1.5s. The embers are born in the sim (game.js), so
    // they freeze with the world.
    if (g.dashEmbers) for (let bi = 0; bi < g.dashEmbers.length; bi++) {
      const b = g.dashEmbers[bi];
      if (!vis(b.x1, b.y1) && !vis(b.x2, b.y2)) continue; // cull in world space
      const a = Math.min(1, b.t / 1.5);
      const fl = 0.82 + 0.18 * Math.abs(Math.sin(g.time * 21 + bi * 2.7 + b.x1 * 0.013)); // flicker
      const W = CFG.deep.emberwake.halfW * 2 * S; // the ribbon is the band
      const x0 = sx(b.x1), y0 = sy(b.y1), x1 = sx(b.x2), y1 = sy(b.y2);
      const lx = x1 - x0, ly = y1 - y0;
      const ll = Math.hypot(lx, ly);
      if (ll < 1) continue; // a zero-length dash (rooted) has no capsule
      // b59.149e (device: "I still don't want the glow on the edge"): the
      // outer shimmer layer is GONE. (The transparent-edge request that
      // came with it was walked back — 149f–h, "made the whole thing
      // disappear", 149i: solid shot-8 rim restored.)
      // b59.149d: red is the rim only; the body is orange/amber, the
      // white-hot core is wide.
      ctx.lineCap = 'round';
      // THE band's own path (b59.149j — the real bug behind 149e–i): when
      // the outer shimmer layer was removed (149e) its beginPath/moveTo/
      // lineTo went with it, so this stroke was drawing a STALE path and
      // the band never rendered (only the particles showed). The capsule
      // path is set explicitly, right here, for the gradient stroke.
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
      const nX = -ly / ll, nY = lx / ll;
      const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, hw = W / 2;
      const gr = ctx.createLinearGradient(mx - nX * hw, my - nY * hw, mx + nX * hw, my + nY * hw);
      // b59.149i: the shot-8 gradient (the "almost there" look) — red rim →
      // orange → amber → white-hot core. b59.149k/l (device): now that the
      // band actually renders (the 149j path fix), a transparent stop at
      // the edge softens the cut — extended to the outer ~14% for a longer
      // fade (149l), the body still solid out to the amber stops.
      gr.addColorStop(0.0, withAlpha('#ff3b1f', 0));
      gr.addColorStop(0.14, withAlpha('#ff3b1f', 0.5 * a * fl));
      gr.addColorStop(0.18, withAlpha('#ff6a1f', 0.7 * a * fl));
      gr.addColorStop(0.42, withAlpha('#ffb04a', 0.85 * a * fl));
      gr.addColorStop(0.5, withAlpha('#fff3d9', 0.95 * a * fl));
      gr.addColorStop(0.58, withAlpha('#ffb04a', 0.85 * a * fl));
      gr.addColorStop(0.82, withAlpha('#ff6a1f', 0.7 * a * fl));
      gr.addColorStop(0.86, withAlpha('#ff3b1f', 0.5 * a * fl));
      gr.addColorStop(1.0, withAlpha('#ff3b1f', 0));
      ctx.strokeStyle = gr;
      ctx.lineWidth = Math.max(5, W);
      ctx.stroke();
    }

    // Presence (b59.44, FE fold): the field draws its light. The card was
    // invisible — the only evidence was damage numbers a bit bigger, and a
    // position card with an invisible position can't be played. A soft pool
    // of your own light under the actors: the RIM is the read (where the
    // bonus ends — you stand in it, the swarm in it burns hotter), the fill
    // the mood. Halo widens it to 220px. With Simulacrum the light stands
    // in two places, so both bodies carry it.
    if (g.player && g.player.stats.presence > 0) {
      const pr = CFG.presence.radius + (g.apexChosen.presence === 'halo' ? CFG.presence.halo - CFG.presence.radius : 0);
      const bodies = [[g.player.x, g.player.y]];
      const ec = g.player.echo;
      if (ec && ec.alive) bodies.push([ec.x, ec.y]);
      for (const [bx, by] of bodies) {
        if (!vis(bx, by)) continue;
        const pxx = sx(bx), pyy = sy(by), prs = pr * S;
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = withAlpha('#c9fbd9', 0.035);
        ctx.beginPath(); ctx.arc(pxx, pyy, prs, 0, TAU); ctx.fill();
        ctx.strokeStyle = withAlpha('#c9fbd9', 0.16);
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(pxx, pyy, prs, 0, TAU); ctx.stroke();
        ctx.globalCompositeOperation = 'source-over';
      }
    }

    // b60.2 (device: "the sweep/field indicators sometimes despawn before
    // the attack has happened ... maybe if the warden goes off screen"):
    // the boss's telegraphs (drops, seams, field zones, the fork, the
    // charge/thrust lines) are drawn INSIDE drawEnemy — culling on the
    // Warden's own position made every one of them vanish while its body
    // was past the far arena rim (the rim is BEYOND the view, by design:
    // the arena is 1.5× the view's reach), while the sim kept the attack
    // running — the disc detonated off the read. The boss (at most one)
    // is never culled: its body is one silhouette the canvas clips for
    // free, and every telegraph draws at its real world spot.
    for (const e of g.enemies) { if (e.boss || vis(e.x, e.y)) this.drawEnemy(e, sx(e.x), sy(e.y), sx, sy); }
    // b59.52 (device: "the white circle contracted around it but didn't
    // seem to do anything") + b59.53 (player: the freeze must bite the
    // PLAYER, and the floor turns slippery): every non-boss body wears an
    // ice coat while the room is LOCKED (the hold) — the read that time
    // stopped. The Warden itself stays crisp — the still point.
    if (g.frozenT > 0) {
      const st = CFG.warden.acts.stillness;
      const u = 1 - Math.min(1, g.frozenT / st.hold); // 0→1 across the hold
      const ve = Math.min(1, u / 0.15, (1 - u) / 0.25);
      if (ve > 0.01) {
        for (const e of g.enemies) {
          if (e.boss || e.dead || !vis(e.x, e.y)) continue;
          ctx.fillStyle = withAlpha('#bfe6ff', 0.20 * ve);
          ctx.beginPath(); ctx.arc(sx(e.x), sy(e.y), (e.radius * 1.2 + 4) * S, 0, TAU); ctx.fill();
        }
      }
    }
    // b59.53 (player: "make the floor visually and physically slippery
    // for a short time"): THE STILLNESS' ICE, drawn. b59.124 (player,
    // device: "the ice floor effect is visually too subtle — draw like a
    // bright cyan floor just in the arenas with some white streak to look
    // like an ice rink"): the old 7%-alpha full-screen sheen was invisible
    // on device. Now a BRIGHT CYAN RINK clipped to the arena circle, with
    // a few fixed white streak chords across it (the hockey-read: THIS
    // FLOOR DOES NOT GRIP). The streaks are deterministic scratches —
    // they do not shimmer. Breathes in fast, wears off at the tail.
    if (g.iceT > 0 && g.arena) {
      const iceDur = CFG.warden.acts.stillness.ice;
      const u = 1 - Math.min(1, g.iceT / iceDur); // 0→1 across the ice
      const ve = Math.min(1, u / 0.08, (1 - u) / 0.16);
      if (ve > 0.01) {
        const ax = sx(g.arena.x), ay = sy(g.arena.y);
        const AR = g.arena.r * S * 0.97;
        ctx.save();
        ctx.beginPath(); ctx.arc(ax, ay, AR, 0, TAU); ctx.clip();
        ctx.fillStyle = withAlpha('#59e8ff', 0.34 * ve);
        ctx.fillRect(ax - AR, ay - AR, AR * 2, AR * 2);
        for (let k = 0; k < 5; k++) {
          const a = -0.55 + k * 0.32;
          const off = (k - 2) * AR * 0.32;
          const len = AR * (0.55 + 0.18 * Math.abs(Math.sin(k * 2.7)));
          const ca = Math.cos(a), sa = Math.sin(a);
          const cx2 = ax - sa * off, cy2 = ay + ca * off;
          ctx.strokeStyle = withAlpha('#ffffff', (0.5 - k * 0.06) * ve);
          ctx.lineWidth = (1.6 + (k % 3)) * S;
          ctx.beginPath();
          ctx.moveTo(cx2 - ca * len / 2, cy2 - sa * len / 2);
          ctx.lineTo(cx2 + ca * len / 2, cy2 + sa * len / 2);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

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

    // R59.20 FE fold: the bolt's IMPACT — a white-blue jagged flash, the one
    // moment in the campaign that looks like lightning. A WORLD hazard draw
    // like the shockwave (survives the caster's death), 0.18s, the jag is
    // seeded at creation so it doesn't shimmer between frames.
    const fx = g.strikeFX;
    if (fx) {
      const k = Math.max(0, fx.t) / 0.18;
      let sd = (Math.floor(fx.seed * 1e6) % 2147483647) || 1;
      const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
      const Lw = Math.hypot(W, H) / (2 * vs) + 300; // corner to corner
      const angs = fx.angs || [fx.ang]; // b59.158: the cross of two perpendicular bolts
      for (const fang of angs) {
        const ca = Math.cos(fang), sa = Math.sin(fang);
        const N = 22, pts = [];
        for (let i = 0; i < N; i++) {
          const f = i / (N - 1) - 0.5;
          const off = (i === 0 || i === N - 1) ? 0 : (rnd() - 0.5) * 46; // inside the 46-wide band
          pts.push([sx(fx.x + ca * f * 2 * Lw - sa * off), sy(fx.y + sa * f * 2 * Lw + ca * off)]);
        }
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = withAlpha('#7fd4ff', 0.5 * k);
        ctx.lineWidth = Math.max(2, 10 * S);
        ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < N; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.stroke();
        ctx.strokeStyle = withAlpha('#eaf6ff', 0.9 * k);
        ctx.lineWidth = Math.max(1, 3 * S);
        ctx.stroke();
      }
      ctx.fillStyle = withAlpha('#dff4ff', 0.7 * k);
      ctx.beginPath(); ctx.arc(sx(fx.x), sy(fx.y), 39 * S * (0.6 + 0.4 * k), 0, TAU); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }

    // b59.155 Detonator: the kill-blast's radius tell — a faint ring at the
    // true blast radius, in the card's tint, that breathes out and fades. It
    // fires on EVERY kill, so it stays a whisper (thin, ~0.14 alpha, 0.3s):
    // the white flash is the beat, the ring just says "that far."
    if (g.aoeRings) for (const ar of g.aoeRings) {
      if (!vis(ar.x, ar.y)) continue;
      const pr = ar.t / ar.life; // 0 fresh → 1 gone
      const k = 1 - pr;
      const rr = ar.r * (0.88 + 0.12 * pr) * S; // a quiet breath out to just past the radius
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = withAlpha('#d6fbb6', 0.14 * k * k);
      ctx.lineWidth = Math.max(1, 1.3 * S);
      ctx.beginPath(); ctx.arc(sx(ar.x), sy(ar.y), rr, 0, TAU); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    }

    // Delayed Fuse (b57): your bomb burning its fuse. R59 (device): "the
    // bombs need a more unique look to set them apart, and the countdown
    // shown visually (not a literal number or bar)". Now a DARK MINE BODY
    // (no other object in the game is a dark circle) with an amber core
    // that winds itself up, and the countdown is the FUSE: a solid amber
    // ring that starts at the blast radius and burns INWARD to the charge,
    // with a spark running around it (three revolutions over the fuse,
    // accelerating in sim — it freezes with the world). The faint dashed
    // ring keeps saying "this floor is live" at the true radius.
    if (g.bombs) for (const b of g.bombs) {
      if (!vis(b.x, b.y)) continue;
      const bx2 = sx(b.x), by2 = sy(b.y);
      const fm = b.fuseMax || CFG.dashBomb.fuse;
      const frac = Math.min(1, Math.max(0, 1 - b.fuse / fm)); // 0 fresh → 1 about to blow
      const blink = 0.5 + 0.5 * Math.sin(b.phase);
      // the live radius: the dashed "this floor is live" ring. b59.160 —
      // THE REAL BUG under the b59.157 "lingering circle" report: this
      // stroke's alpha computed NaN (b.phase never initialised → the first
      // `b.phase += …` in the sim poisoned it), so withAlpha emitted
      // rgba(255,243,196,NaN) — an INVALID colour the canvas silently
      // REFUSES: the strokeStyle assignment never happened and the ring
      // wore the LAST strokeStyle left on the canvas by whatever drew
      // before in the frame. That one leak is every device sighting:
      // leftover = the band's gradient → the ring "culled" everywhere but
      // over the flame trail; leftover = a solid attack line → "the enemy
      // draws a white line and the bomb draws white, a red line and the
      // bomb draws red — the attack nowhere near the bomb" (colour
      // travels through ctx state, not space). The fuse ring below never
      // broke (its alpha comes from fuse, not phase) — the one line of the
      // two the player always saw. Fixed at the source (game.js: phase: 0
      // at creation) + the withAlpha non-finite clamp; the sim's phase is
      // finite from tick one and pinned in smoke. With the leak gone the
      // ring's OWN style finally reaches the canvas, so it keeps its
      // original faint-amber spec (the b59.159 cream recolor was a
      // symptom-chase on a style the canvas was refusing and is reverted)
      // — and since the attacks draw BEFORE it, it rides over them and
      // holds its amber at the crossings.
      const ringStyle = withAlpha('#ffb648', 0.16 + 0.12 * blink);
      ctx.strokeStyle = ringStyle;
      // DEV-ONLY state audit (harness sets window.__bombdbg): read the
      // canvas BACK after the assignment — a refused (invalid) style
      // returns the PREVIOUS draw's strokeStyle, the leak made visible.
      if (window.__bombdbg) {
        window.__bombdbg.push({ set: ringStyle, got: ctx.strokeStyle, ga: ctx.globalAlpha, gco: ctx.globalCompositeOperation });
      }
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 7]);
      ctx.beginPath(); ctx.arc(bx2, by2, b.radius * S, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      // the countdown: the fuse ring burning inward + the spark on it
      const cr = b.radius * (1 - frac) * S;
      if (cr > 3 * S) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = withAlpha('#ffb648', 0.28 + 0.4 * frac);
        ctx.lineWidth = Math.max(1, 1.8 * S);
        ctx.beginPath(); ctx.arc(bx2, by2, cr, 0, TAU); ctx.stroke();
        const sa = b.phase; // phase accumulates in sim, accelerating as the fuse runs
        ctx.fillStyle = withAlpha('#fff3c4', 0.85 + 0.15 * blink);
        ctx.beginPath(); ctx.arc(bx2 + Math.cos(sa) * cr, by2 + Math.sin(sa) * cr, Math.max(1.2, 2.6 * S), 0, TAU); ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
      }
      // the charge: a dark mine body, amber core winding up (blink rate
      // accelerates in sim as the fuse runs out)
      ctx.fillStyle = withAlpha('#2a1a08', 0.9);
      ctx.beginPath(); ctx.arc(bx2, by2, (5.5 + 1.5 * frac) * S, 0, TAU); ctx.fill();
      ctx.strokeStyle = withAlpha('#ffb648', 0.5 + 0.5 * blink);
      ctx.lineWidth = Math.max(1, 1.6 * S);
      ctx.beginPath(); ctx.arc(bx2, by2, (5.5 + 1.5 * frac) * S, 0, TAU); ctx.stroke();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = withAlpha('#ff9a3c', 0.35 + 0.5 * blink);
      ctx.beginPath(); ctx.arc(bx2, by2, (3 + 3 * blink + 2 * frac) * S, 0, TAU); ctx.fill();
      ctx.fillStyle = withAlpha('#fff3c4', 0.45 + 0.55 * blink);
      ctx.beginPath(); ctx.arc(bx2, by2, (1.8 + 1.4 * blink) * S, 0, TAU); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    // The detonation: one fast ring out to the live radius, then gone.
    if (g.bombBlast) {
      const bb = g.bombBlast, k = Math.min(1, bb.t / 0.4);
      const bbx = sx(bb.x), bby = sy(bb.y);
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = withAlpha('#ffcf7a', (1 - k) * 0.8);
      ctx.lineWidth = Math.max(2, 12 * (1 - k) * S);
      ctx.beginPath(); ctx.arc(bbx, bby, Math.max(1, k * bb.max * S), 0, TAU); ctx.stroke();
      // b59.160 (device: "an indicator that should have disappeared has
      // remained"): the additive fill disc read as a lingering ORB on the
      // dead bomb's spot — the expanding ring is the blast, the fill drops
      // to a whisper so the pop reads as a ring, not a leftover indicator.
      ctx.fillStyle = withAlpha('#fff3c4', (1 - k) * 0.10);
      ctx.beginPath(); ctx.arc(bbx, bby, Math.max(1, k * bb.max * 0.6 * S), 0, TAU); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    // Chain Arc (b57): the zap lines, 0.16s of gold from shot to shot.
    if (g.arcs) for (const a2 of g.arcs) {
      const k2 = Math.max(0, a2.t / 0.16);
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = withAlpha('#ffe9a0', k2 * 0.7);
      ctx.lineWidth = Math.max(1, 2.5 * k2 * S);
      ctx.beginPath(); ctx.moveTo(sx(a2.x1), sy(a2.y1)); ctx.lineTo(sx(a2.x2), sy(a2.y2)); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    }
    // Overload (b59.44): the beam — a white-hot line through the arena,
    // 0.25s of light. The big swing has to read LOUD at phone scale.
    if (g.beams) for (const bm of g.beams) {
      const k2 = Math.max(0, bm.t / CFG.overload.life); // QA B3: track the sim's life, not a copy
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = withAlpha('#fff6d8', k2 * 0.9);
      ctx.lineWidth = Math.max(2, 7 * k2 * S);
      ctx.beginPath(); ctx.moveTo(sx(bm.x1), sy(bm.y1)); ctx.lineTo(sx(bm.x2), sy(bm.y2)); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    }
    // Afterlight (b59.44, FE sign-off): the lingering cut — white-hot at
    // birth, cooling to ember as it fades. Your light, not a hazard: warm,
    // additive, under everything.
    if (g.burnLines) for (const bl of g.burnLines) {
      const k2 = Math.max(0, bl.t / CFG.overload.alDur); // 1 → 0 over the life
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = withAlpha('#ff9a3c', 0.10 + 0.25 * k2);
      ctx.lineWidth = Math.max(1.5, 7 * k2 * S);
      ctx.beginPath(); ctx.moveTo(sx(bl.x1), sy(bl.y1)); ctx.lineTo(sx(bl.x2), sy(bl.y2)); ctx.stroke();
      ctx.strokeStyle = withAlpha('#fff6d8', 0.4 * k2);
      ctx.lineWidth = Math.max(1, 2 * S);
      ctx.beginPath(); ctx.moveTo(sx(bl.x1), sy(bl.y1)); ctx.lineTo(sx(bl.x2), sy(bl.y2)); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    }
    // Seismic Dash (b59.50, device: "no indicator for the player doing
    // shockwave dash"): the ground wave, drawn — a warm ring blooming out of
    // the feet over 0.35s at the wave's true radius (the Warden's shockwave
    // grammar, from the player's side). Same colour as the dash's burst.
    if (g.dashShocks) for (const d of g.dashShocks) {
      const k = Math.max(0, d.t / 0.35); // 1 → 0 over the life
      const rr = d.r * (0.25 + 0.75 * (1 - k)); // blooms 25% → 100% of R
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = withAlpha('#e8b070', k * 0.7);
      ctx.lineWidth = Math.max(1.5, (1.5 + 4 * k) * S);
      ctx.beginPath(); ctx.arc(sx(d.x), sy(d.y), Math.max(1, rr * S), 0, TAU); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    }

    // THE DESCENT (R41; R57 forked): the fourth universal legibility cue.
    // Opened on a Warden's death — a gate, not a pickup. Theme-neutral cool
    // white in every world: the descent belongs to every world, not to one
    // of them. Now up to TWO gates, each wearing the name of the world it
    // opens onto — the descent is a choice. Off-screen: a cool-white edge
    // chevron — the exact twin of the red threat chevron. "Red = don't go,
    // white = go."
    for (const pt of g.portals) {
      this.drawPortal(g, sx, sy, W, H, pt);
    }

    // b53: the streak readout moved to the HUD (BEACON ×N label) — the ring
    // shared the Warden's hazard-ring shape (FE b50 first-class finding).
    // b59.31: the meter's fullness is measured against the CAP (the Bank
    // apex grows it), and the OVERDRIVE flag is the sim's own verdict.
    this.drawSwampPools(g, sx, sy); // b59.112: every lit pool, under every body
    this.drawPlayer(g.player, sx, sy, g.streakMult, g.glow / g.glowCap(), g.overdrive);
    // b59.134 Moons: the ring — small satellites on a fixed orbit around
    // you, wearing your own skin (they are YOUR moons, not the world's).
    const nm = g.player.stats.moons;
    if (nm) {
      const M = CFG.moons;
      // b59.145: the effective ring (count/size/orbit) comes from the sim
      // (p.moonGeom) — the Binary Moons and Far Orbit apexes reshape the
      // ring and the draw follows 1:1 (never a second geometry).
      const mg = g.player.moonGeom || { count: nm, size: M.size, orbit: M.radius };
      const skp2 = this.skin.player || {};
      const headC = skp2.head || '#ffffff';
      for (let i = 0; i < mg.count; i++) {
        const a = g.player.moonPhase + (i / mg.count) * TAU;
        // b59.144 (device: companions vanished past a certain world X): vis()
        // tests WORLD coords against camX/camY — cull in world space, then
        // transform to screen (the old screen-coord test silently dropped the
        // ring once the player's world coords drifted from the origin).
        const mwx = g.player.x + Math.cos(a) * mg.orbit, mwy = g.player.y + Math.sin(a) * mg.orbit;
        if (!vis(mwx, mwy)) continue;
        const mx = sx(mwx), my = sy(mwy);
        this.glow(mx, my, mg.size * 2.4 * S, headC, 0.35);
        ctx.fillStyle = headC;
        ctx.beginPath(); ctx.arc(mx, my, Math.max(1, mg.size * S), 0, TAU); ctx.fill();
      }
    }
    // b59.134 Friend: a simple smiley face, tinted with the player's
    // current world-skin — "one of you", not a foreign object in the world.
    // White flash while his hurtT runs (the same hurt language as you).
    const kf = g.player.kin;
    if (kf && kf.alive) {
      // b59.144 (device): cull in WORLD space (vis tests world coords vs
      // camX/camY). The old screen-coord test dropped the friend past a
      // certain world X while his bolts (culled in world space) kept flying —
      // "I can see his projectiles but not him."
      if (vis(kf.x, kf.y)) {
        const fx = sx(kf.x), fy = sy(kf.y);
        const fr = Math.max(2, kf.radius * (CFG.player.drawScale || 1) * S);
        const skp3 = this.skin.player || {};
        const fc = skp3.body || CFG.palette.player;
        const hurt = kf.hurtT > 0;
        this.glow(fx, fy, fr * 2.2, fc, hurt ? 0.5 : 0.28);
        const bodyCol = hurt ? '#ffffff' : fc;
        ctx.fillStyle = bodyCol;
        ctx.beginPath(); ctx.arc(fx, fy, fr, 0, TAU); ctx.fill();
        // The face ink picks the higher-contrast of the dark ink and white
        // against the body being drawn: a dark body (the abyss/inkwell skins)
        // needs a light face, a light body a dark one (crossover ~138).
        const ink = luminance(bodyCol) < 138 ? '#ffffff' : '#14141c';
        ctx.fillStyle = ink;
        ctx.beginPath(); ctx.arc(fx - fr * 0.32, fy - fr * 0.18, Math.max(0.8, fr * 0.13), 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.arc(fx + fr * 0.32, fy - fr * 0.18, Math.max(0.8, fr * 0.13), 0, TAU); ctx.fill();
        ctx.strokeStyle = ink;
        ctx.lineWidth = Math.max(1, fr * 0.12);
        ctx.beginPath(); ctx.arc(fx, fy + fr * 0.08, fr * 0.42, 0.25 * Math.PI, 0.75 * Math.PI); ctx.stroke();
        // b59.145 Friend/Taunt Cry: the shout is live — a ring around him
        // for the 10s it runs (tell #1; the heads turning is tell #2).
        if (kf.tauntT > 0) {
          ctx.strokeStyle = 'rgba(251, 182, 242, 0.85)';
          ctx.lineWidth = Math.max(1.5, fr * 0.16);
          ctx.beginPath(); ctx.arc(fx, fy, fr * 1.9, 0, TAU); ctx.stroke();
        }
      }
    }
    // b59.32 Simulacrum (deep): the second you — the same worm beside you at
    // the widened offset, its own pool. b59.33 (PLAYER CALL): the echo wears
    // NO tint — it is the same warm-gold "you" as the main body. The mint was
    // a crutch for the b59.32 overlap (two same-colour worms fused at 60px);
    // at offset 112 the GAP is what says "two bodies," so the colour returns
    // to one. The echo's IDENTITY now lives only in its events (the mint
    // death-shatter / pick beat in game.js) and the HUD echo bar — never the
    // body. FE P0-1's legibility risk (same-colour reads as one fat worm) is
    // retired by the 112 gap, verified on the roster frame.
    const ec = g.player.echo;
    if (ec && ec.alive) {
      const off = CFG.deep.simulacrum.offset;
      this.drawPlayer({ ...g.player, x: ec.x, y: ec.y, hp: ec.hp, maxHp: ec.maxHp, absentT: 0,
        trail: g.player.trail.map((t) => ({ x: t.x + off, y: t.y, life: t.life })) },
        sx, sy, g.streakMult, g.glow / g.glowCap(), g.overdrive, null, Math.PI); // b59.112: the echo's lantern breathes half a cycle out of phase
    }

    for (const pt of g.particles) {
      if (!vis(pt.x, pt.y)) continue;
      const x = sx(pt.x), y = sy(pt.y);
      const a = Math.max(0, pt.life / pt.maxLife);
      this.glow(x, y, pt.size * 3, pt.color, a * 0.9);
    }

    this.drawOffscreenThreats(g, W, H, sx, sy);
    this.drawForeground(g, W, H, sx, sy);

    // (b57 device call: the Warden pre-warning's red EDGE bands are gone —
    // the player read them as an attack telegraph and didn't like them.
    // The herald keeps its sub-rumble + tremor (director/audio), and the
    // boss's own in-world telegraph (ring/disc around the Warden) still
    // marks its attacks. The red border is now RESERVED for low health —
    // see drawForeground: red edges = "you are about to die", nothing else.)

    // Glow: as your light fails, the dark closes in — meter feedback, not a
    // state (R48: the dim breathing is gone with the dim; the fade is a
    // smooth function of the fuel, visible and proportional).
    const gf = g.glow / g.glowCap(); // b59.31: Bank apex grows the cap
    if (gf < 1) {
      const va = (1 - gf) * 0.65;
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
    // b59.73 (player: "remove the red border flash when a warden does a
    // charge attack"): the full-screen red border during the telegraph is
    // GONE — it also violated the b57 reservation a few lines up (red
    // edges = "you are about to die", NOTHING else). The chevron above
    // keeps the off-screen boss findable, and the in-world telegraph (the
    // charge line) still marks the attack where it happens.
  }

  // b59.170: THE SURFACE — the world outside the depths. A new, pleasant
  // landscape (its own sky, sun and field — NO depth asset is reused), with
  // the run's bodies walking into the low sun in their final form. Driven
  // entirely by g.surfacing.t (the sim timeline), so the freeze is exact:
  // stop advancing t and the frame is still. The name screen loads over it.
  drawSurfaceScene(g, W, H) {
    const ctx = this.ctx;
    const S = this.ss;
    const st = g.surfacing || { t: 0, hasFriend: false, hasEcho: false };
    const t = st.t;
    // Timeline (CFG.surface, shared with the sim). b59.174 — the full
    // ceremony: WHITE (4s held at the threshold) → FADE (2s into the
    // landscape; the music swells in on the same 2s) → the field stands
    // EMPTY for the rest of the spawn beat → SPAWN (the figures) → the
    // long-lens WALK (5s) → freeze. spawn is measured from the fade's start.
    const WHITE = CFG.surface.white, FADE = CFG.surface.fade, SPAWN = CFG.surface.spawn, WALK = CFG.surface.walk;
    const spawnAt = WHITE + SPAWN;
    const walkT = t < spawnAt ? 0 : clamp((t - spawnAt) / WALK, 0, 1);
    const walkStarted = t >= spawnAt;
    const horizonY = H * 0.36;
    const h = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };

    // ---- SKY (dawn, calm) ---------------------------------------------
    const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
    sky.addColorStop(0, '#86b6dd');      // a quiet pale blue up top
    sky.addColorStop(0.5, '#f4cfa6');    // soft peach mid
    sky.addColorStop(1, '#ffedc8');      // warm cream at the horizon
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, horizonY + 2);

    // ---- SUN (the big warm light you walk toward) ---------------------
    const sunX = W * 0.5, sunY = horizonY - H * 0.05, sunR = W * 0.20;
    ctx.globalCompositeOperation = 'lighter';
    const halo = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, sunR * 3.6);
    halo.addColorStop(0, 'rgba(255,246,220,0.95)');
    halo.addColorStop(0.3, 'rgba(255,230,175,0.55)');
    halo.addColorStop(1, 'rgba(255,224,160,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
    const sun = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, sunR);
    sun.addColorStop(0, '#fffef8');
    sun.addColorStop(0.7, '#fff3d2');
    sun.addColorStop(1, '#ffe3a6');
    ctx.fillStyle = sun;
    ctx.beginPath(); ctx.arc(sunX, sunY, sunR, 0, TAU); ctx.fill();

    // ---- DRIFTING CLOUDS (soft, slow, alive while the walk runs) ------
    for (let i = 0; i < 4; i++) {
      const baseY = horizonY * (0.24 + 0.15 * i) + h(i + 9) * 22;
      const drift = ((t * (6 + i * 2) + h(i) * 500) % (W + 240)) - 120;
      const cw = 72 + h(i + 3) * 62;
      const ca = 0.5 + 0.3 * h(i + 5);
      ctx.fillStyle = `rgba(255,248,238,${ca})`;
      ctx.beginPath();
      ctx.ellipse(drift, baseY, cw, cw * 0.34, 0, 0, TAU);
      ctx.ellipse(drift + cw * 0.5, baseY + 6, cw * 0.6, cw * 0.26, 0, 0, TAU);
      ctx.ellipse(drift - cw * 0.5, baseY + 8, cw * 0.55, cw * 0.24, 0, 0, TAU);
      ctx.fill();
    }

    // ---- DISTANT HILLS (hazy, the sun sets behind them) ---------------
    const hills = [
      { cx: W * 0.18, w: W * 0.62, hp: H * 0.10, c: 'rgba(214,196,150,0.55)' },
      { cx: W * 0.85, w: W * 0.7, hp: H * 0.13, c: 'rgba(196,180,140,0.6)' },
      { cx: W * 0.5, w: W * 1.05, hp: H * 0.07, c: 'rgba(224,206,158,0.5)' },
    ];
    for (const hl of hills) {
      ctx.fillStyle = hl.c;
      ctx.beginPath();
      ctx.ellipse(hl.cx, horizonY + 4, hl.w / 2, hl.hp, 0, Math.PI, TAU);
      ctx.fill();
    }

    // ---- FIELD (the meadow you walk out onto) -------------------------
    const field = ctx.createLinearGradient(0, horizonY, 0, H);
    field.addColorStop(0, '#f2e0b0');    // sunlit gold near the horizon
    field.addColorStop(0.3, '#c3da8c');  // fresh meadow
    field.addColorStop(1, '#8cbe68');    // deeper green toward the camera
    ctx.fillStyle = field;
    ctx.fillRect(0, horizonY, W, H - horizonY);
    // the sunlit PATH — a bright band converging from the near field up to
    // the sun. It is the eye's arrow: from your feet, to the light.
    const wTop = W * 0.09, wBot = W * 0.6;
    const path = ctx.createLinearGradient(0, horizonY, 0, H);
    path.addColorStop(0, 'rgba(255,244,200,0.7)');
    path.addColorStop(1, 'rgba(255,240,190,0.12)');
    ctx.fillStyle = path;
    ctx.beginPath();
    ctx.moveTo(sunX - wTop / 2, horizonY);
    ctx.lineTo(sunX + wTop / 2, horizonY);
    ctx.lineTo(W / 2 + wBot / 2, H);
    ctx.lineTo(W / 2 - wBot / 2, H);
    ctx.closePath(); ctx.fill();
    // soft warm light pools (very low alpha — a painted field, not stickers)
    ctx.globalAlpha = 0.1;
    for (let i = 0; i < 6; i++) {
      const fy = horizonY + (H - horizonY) * (0.2 + 0.72 * h(i + 20));
      const fx = h(i + 40) * W;
      const fr = (50 + h(i + 60) * 100) * (0.5 + 0.5 * (fy - horizonY) / (H - horizonY));
      ctx.fillStyle = i % 2 ? '#fff3c8' : '#79a856';
      ctx.beginPath(); ctx.ellipse(fx, fy, fr, fr * 0.4, 0, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // flowers — scattered by hash, denser + bigger near the camera (the
    // perspective that says "this is ground you stand on"), white + gold.
    for (let i = 0; i < 190; i++) {
      const v = h(i + 7);                // depth 0..1 (1 = near camera)
      const fy = horizonY + Math.pow(v, 1.6) * (H - horizonY);
      const fx = h(i + 33) * W;
      const s = (0.8 + 3.0 * v) * S;
      const r = h(i + 77);
      ctx.fillStyle = r > 0.72 ? 'rgba(255,224,150,0.9)' : (r > 0.4 ? 'rgba(255,255,255,0.85)' : 'rgba(255,196,206,0.7)');
      ctx.beginPath(); ctx.arc(fx, fy, s, 0, TAU); ctx.fill();
    }
    // a warm haze band melts the horizon seam
    const hz = ctx.createLinearGradient(0, horizonY - 26, 0, horizonY + 40);
    hz.addColorStop(0, 'rgba(255,238,200,0)');
    hz.addColorStop(0.5, 'rgba(255,240,205,0.5)');
    hz.addColorStop(1, 'rgba(255,240,205,0)');
    ctx.fillStyle = hz;
    ctx.fillRect(0, horizonY - 26, W, 66);

    // ---- THE WALK (bodies in their final form) ------------------------
    // A long lens (player ruling): they start BIG and close — the camera just
    // behind them — and walk the whole field toward the sun, shrinking by
    // true perspective (size ∝ distance to the horizon) until they are dots,
    // then fade out of sight. The freeze is the empty landscape: you walked
    // them off, into the light.
    const startPY = H * 0.90, endPY = horizonY + H * 0.006, startScale = 2.8;
    const persp = (fy) => {
      const d = Math.max(0.001, fy - horizonY);      // near = big, far = small
      const sc = startScale * d / (startPY - horizonY);
      const al = clamp((sc - 0.10) / (0.45 - 0.10), 0, 1); // fade as they vanish
      return { sc, al };
    };
    const py = startPY + (endPY - startPY) * walkT;
    const px = W * 0.5;
    const idX = (x) => x, idY = (y) => y;            // stage coords are screen
    const p0 = persp(py);
    const off = 34 * p0.sc, lag = 10 * p0.sc;        // side-by-side, one step back
    const figure = (fx, fy, kind, p) => {
      const pr = persp(fy);
      if (pr.al <= 0) return;                          // gone — the freeze
      ctx.save();
      ctx.globalAlpha = pr.al;
      ctx.translate(fx, fy); ctx.scale(pr.sc, pr.sc); ctx.translate(-fx, -fy);
      // soft contact shadow seats the body in the field (and lifts a pale
      // body off a pale ground without adding a halo).
      ctx.fillStyle = 'rgba(70,90,45,0.24)';
      ctx.beginPath(); ctx.ellipse(fx, fy + 15 * S * 0.7, 15 * S * 1.15, 15 * S * 0.4, 0, 0, TAU); ctx.fill();
      if (kind === 'friend') {
        const skp3 = this.skin.player || {};
        const fr = Math.max(2, (CFG.kin.radius || 30) * (CFG.player.drawScale || 1) * S * 0.9);
        const fc = skp3.body || CFG.palette.player;
        this.glow(fx, fy, fr * 2.2, fc, 0.28);
        ctx.fillStyle = fc;
        ctx.beginPath(); ctx.arc(fx, fy, fr, 0, TAU); ctx.fill();
        const ink = luminance(fc) < 138 ? '#ffffff' : '#14141c';
        ctx.fillStyle = ink;
        ctx.beginPath(); ctx.arc(fx - fr * 0.32, fy - fr * 0.18, Math.max(0.8, fr * 0.13), 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.arc(fx + fr * 0.32, fy - fr * 0.18, Math.max(0.8, fr * 0.13), 0, TAU); ctx.fill();
        ctx.strokeStyle = ink; ctx.lineWidth = Math.max(1, fr * 0.12);
        ctx.beginPath(); ctx.arc(fx, fy + fr * 0.08, fr * 0.42, 0.25 * Math.PI, 0.75 * Math.PI); ctx.stroke();
      } else {
        this.drawPlayer({ ...g.player, x: fx, y: fy, trail: [] }, idX, idY, 0, 1, false);
      }
      ctx.restore();
    };
    // companions first (behind), the player last (the subject, in front) —
    // only once the spawn beat is up; before it the field is empty
    // (b59.174: "after 4 seconds the characters spawn").
    if (walkStarted) {
      if (st.hasEcho) figure(px - off, py - lag, 'echo', g.player);
      if (st.hasFriend) figure(px + off, py - lag, 'friend', g.player);
      figure(px, py, 'player', g.player);
    }

    // ---- THE WHITE HOLD + FADE (b59.174: the threshold) ----------------
    // Four seconds of white at the portal's threshold (the player's own
    // sequence), then a 2s fade into the landscape — the same 2s the
    // surface music takes to swell in, so the scene and the score arrive
    // together. Warm white, continuous with the portal's #fff3c4 flash.
    const veilA = t < WHITE ? 1 : clamp(1 - (t - WHITE) / FADE, 0, 1);
    if (veilA > 0) {
      ctx.fillStyle = `rgba(255,250,240,${veilA.toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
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
  drawPortal(g, sx, sy, W, H, p) {
    const ctx = this.ctx;
    const S = this.ss;
    const V = CFG.portal.visual;
    const px = sx(p.x), py = sy(p.y);
    const gr = Math.min(1, p.t / V.grow);
    const R = CFG.portal.r * S * (0.4 + 0.6 * easeOutBack(gr));
    const col = V.color;
    // b59.103 FE: the finale gate wears the same door, but its LABEL is
    // warm — the eye links gate → warm-white flash → end screen.
    const nameCol = p.theme === 'surface' ? '#fff3c4' : col;
    // b59.170 (B): the surface portal is the ONE gate that isn't a descent —
    // it is WARM light from ABOVE (the way out is up), not the cool-white
    // downward gate every other world wears.
    const isSurface = p.theme === 'surface';
    const gateCol = isSurface ? '#ffe6a0' : col;
    const haloCol = isSurface ? '#ffe0a0' : V.halo;
    const pObj = ((this.skin.shape || {}).portal || {}).object;
    const isObj = this.skin.material === 'object';
    if (isSurface) {
      // The EXIT: a warm opening with a beam of light rising off the top of
      // the screen — light FROM ABOVE, breathing. The visual tell stands on
      // its own (no audio reliance); the player reads "the way out is up"
      // before they walk in.
      const beamPulse = 0.85 + 0.15 * Math.sin(this.bgTime * V.breath);
      const beam = ctx.createLinearGradient(0, py, 0, py - R * 6);
      beam.addColorStop(0, withAlpha(gateCol, 0.55 * gr * beamPulse));
      beam.addColorStop(1, withAlpha(gateCol, 0));
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(px - R * 0.72, py);
      ctx.lineTo(px + R * 0.72, py);
      ctx.lineTo(px + R * 1.6, py - R * 6);
      ctx.lineTo(px - R * 1.6, py - R * 6);
      ctx.closePath(); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      const grad = ctx.createRadialGradient(px, py, 0, px, py, R * 1.5);
      grad.addColorStop(0, withAlpha('#fffdf5', V.discA * 1.15 * gr));
      grad.addColorStop(0.4, withAlpha(gateCol, V.discA * 0.85 * gr));
      grad.addColorStop(1, withAlpha(gateCol, 0));
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(px, py, R * 1.5, 0, TAU); ctx.fill();
    } else if (isObj && pObj) {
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
    this.glow(px, py, CFG.portal.r * V.haloR * haloRMul * (1 + 0.12 * Math.sin(this.bgTime * V.breath)), haloCol, V.haloA * haloMul * gr);
    // 3. counter-rotating arcs (thick, bright)
    const spin = this.bgTime * V.spin;
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = withAlpha(gateCol, 0.9 * gr);
    ctx.lineWidth = Math.max(2, V.ringW * S);
    ctx.beginPath(); ctx.arc(px, py, R, spin, spin + 4.4); ctx.stroke();
    ctx.strokeStyle = withAlpha(gateCol, 0.8 * gr);
    ctx.beginPath(); ctx.arc(px, py, R * 0.82, -spin * V.spin2, -spin * V.spin2 + 3.6); ctx.stroke();
    // 4. tick ring: 8 marks just outside the gate
    ctx.strokeStyle = withAlpha(gateCol, 0.7 * gr);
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
      if (isObj && !isSurface) {
        ctx.strokeStyle = withAlpha(col, 0.55 * k);
        ctx.lineWidth = Math.max(1, (2 + 5 * k) * S);
        ctx.beginPath(); ctx.arc(px, py, R * (1.05 + openT * 2), 0, TAU); ctx.stroke();
      } else this.glow(px, py, CFG.portal.r * V.openFlash.r * (1 + openT * 2), gateCol, V.openFlash.a * k);
    }
    const m = V.edge.m;
    // The world's name (R57 player call): the forked descent is a CHOICE —
    // each gate is labelled with the place it opens onto, so the player can
    // read the map and pick their next world. On-screen only (the chevron
    // below is the off-screen substitute). Dark stroke for legibility on
    // bright worlds (the Inkwell) like the dark on cool white everywhere.
    if (px > -m && px <= W + m && py > -m && py <= H + m) {
      const name = placeName(p.theme);
      const fs = Math.max(11, 16 * S);
      ctx.font = `600 ${fs}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      const ly = py - R * 1.5;
      ctx.lineWidth = Math.max(2, 3 * S);
      ctx.strokeStyle = 'rgba(4,5,14,0.7)';
      ctx.strokeText(name, px, ly);
      ctx.fillStyle = withAlpha(nameCol, 0.95 * gr);
      ctx.fillText(name, px, ly);
    }
    // Off-screen: the cool-white twin of the threat chevron. The gate
    // spawned 260px away — you walk toward it; if you turn around it must
    // stay findable. (drawOffscreenThreats is the red twin: don't go.)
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
      // FE fold (R57): at phone width the two gates start OFF-screen — the
      // player picks a direction before the on-screen label arrives. The
      // chevron already says "go"; now it also says WHERE. The name sits
      // just inside the edge, beside the chevron.
      {
        const name = placeName(p.theme);
        const fs = Math.max(10, 13 * S);
        const ix = W / 2 - cx, iy = H / 2 - cy;
        const id = Math.hypot(ix, iy) || 1;
        const tx = cx + (ix / id) * sz * 1.7;
        const ty = cy + (iy / id) * sz * 1.7;
        ctx.font = `600 ${fs}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = Math.max(2, 3 * S);
        ctx.strokeStyle = 'rgba(4,5,14,0.7)';
        ctx.strokeText(name, tx, ty);
        ctx.fillStyle = withAlpha(nameCol, 0.95 * gr * (0.6 + 0.4 * al));
        ctx.fillText(name, tx, ty);
      }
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
    } else if (obj === 'tombGate') { // a chalk tombstone — the proof is complete
      const stone = roundedRectPts(px, py + r * 0.1, r * 0.9, r * 0.9, r * 0.42);
      fillPoly(ctx, stone, '#d8e4d8', 0.9 * gr); strokePoly(ctx, stone, Math.max(1.5, 3 * S), '#5a7a6a', 0.9 * gr);
      line(ctx, px, py - r * 0.15, px, py + r * 0.2, Math.max(1, 2 * S), '#5a7a6a', 0.8 * gr);
      line(ctx, px - r * 0.15, py - r * 0.05, px + r * 0.15, py - r * 0.05, Math.max(1, 2 * S), '#5a7a6a', 0.8 * gr);
      for (const off of [-1, 1])
        line(ctx, px + off * r * 0.5, py + r * 0.55, px + off * r * 0.62, py + r * 0.3, Math.max(0.75, 1.5 * S), '#7a9a80', 0.7 * gr);
      corePx(ctx, px, py + r * 0.1, r * 0.14, '#ffffff', 0.9 * gr);
    } else if (obj === 'cactusGate') { // a blooming saguaro — the desert opens
      const trunk = roundedRectPts(px, py + r * 0.15, r * 0.4, r * 0.95, r * 0.2);
      fillPoly(ctx, trunk, '#6a9a5a', 0.9 * gr); strokePoly(ctx, trunk, Math.max(1, 2 * S), '#3a5a30', 0.8 * gr);
      const arm = roundedRectPts(px + r * 0.42, py - r * 0.05, r * 0.3, r * 0.6, r * 0.15);
      fillPoly(ctx, arm, '#6a9a5a', 0.9 * gr); strokePoly(ctx, arm, Math.max(1, 2 * S), '#3a5a30', 0.8 * gr);
      const bloom = starPts(px, py - r * 0.42, 6, r * 0.28, r * 0.14, t * 0.4);
      fillPoly(ctx, bloom, '#ffd848', 0.95 * gr);
      corePx(ctx, px, py - r * 0.42, r * 0.1, '#ffffff', 0.9 * gr);
    } else if (obj === 'colonyGate') { // a colony: a ring of bacteria around a bright core
      const rot = t * 0.25;
      for (let i = 0; i < 12; i++) {
        const a = rot + (i / 12) * TAU;
        const cell = discPts(px + Math.cos(a) * r * 0.62, py + Math.sin(a) * r * 0.62, r * 0.14);
        fillPoly(ctx, cell, '#e8c8c0', 0.85 * gr);
      }
      const c = discPts(px, py, r * 0.34);
      fillPoly(ctx, c, '#fff0c0', 0.95 * gr); strokePoly(ctx, c, Math.max(1, 1.5 * S), '#b0a060', 0.8 * gr);
      corePx(ctx, px, py, r * 0.14, '#ffffff', 0.9 * gr);
    } else if (obj === 'ringGate') { // a ringed planet — the belt opens
      const planet = discPts(px, py, r * 0.5);
      fillPoly(ctx, planet, '#c8a878', 0.9 * gr); strokePoly(ctx, planet, Math.max(1, 2 * S), '#6a5030', 0.8 * gr);
      corePx(ctx, px - r * 0.12, py - r * 0.1, r * 0.09, mixHex('#c8a878', '#000000', 0.4), 0.8 * gr);
      corePx(ctx, px + r * 0.14, py + r * 0.12, r * 0.07, mixHex('#c8a878', '#000000', 0.4), 0.8 * gr);
      ctx.save(); ctx.translate(px, py); ctx.rotate(-0.4 + Math.sin(t * 0.1) * 0.05);
      ctx.strokeStyle = withAlpha('#e8d8a8', 0.8 * gr);
      ctx.lineWidth = Math.max(1, 2.2 * S);
      ctx.beginPath(); ctx.ellipse(0, 0, r * 0.85, r * 0.26, 0, 0, TAU); ctx.stroke();
      const ma = t * 0.5;
      corePx(ctx, Math.cos(ma) * r * 0.85, Math.sin(ma) * r * 0.26, r * 0.09, '#fff0c0', 0.9 * gr);
      ctx.restore();
    } else if (obj === 'stormEye') { // the eye of the storm: a calm dark disc inside a rotating spiral rim
      const rot = t * 0.4;
      for (const [rad, ph, al] of [[1.05, 0, 0.85], [0.85, 2.1, 0.7], [0.68, 4.2, 0.55]]) { // the spiral
        ctx.strokeStyle = withAlpha('#c8d8f0', al * gr);
        ctx.lineWidth = Math.max(1, 2.6 * S);
        ctx.beginPath(); ctx.arc(px, py, r * rad, rot + ph, rot + ph + 4.4); ctx.stroke();
      }
      const eye = discPts(px, py, r * 0.55);
      fillPoly(ctx, eye, '#0a0d16', 0.95 * gr);
      strokePoly(ctx, eye, Math.max(1, 2 * S), '#5a6a8a', 0.8 * gr);
      corePx(ctx, px, py, r * 0.14, '#8fa8c8', 0.7 * gr);
    } else if (obj === 'lilyGate') { // a ring of lily pads around a calm pool
      const rot = t * 0.15;
      for (let i = 0; i < 9; i++) {
        const a = rot + (i / 9) * TAU;
        const cx2 = px + Math.cos(a) * r * 0.7, cy2 = py + Math.sin(a) * r * 0.7;
        const pr = r * (0.2 + 0.06 * Math.sin(i * 2.4));
        ctx.beginPath(); // the pad: a disc with a wedge notch facing the centre
        ctx.moveTo(cx2, cy2);
        ctx.arc(cx2, cy2, pr, a + Math.PI + 0.35, a + Math.PI - 0.35 + TAU);
        ctx.closePath();
        ctx.fillStyle = withAlpha('#3a4a2a', 0.9 * gr); ctx.fill();
        ctx.strokeStyle = withAlpha('#222e18', 0.8 * gr); ctx.lineWidth = Math.max(0.75, 1.5 * S); ctx.stroke();
      }
      const pool = discPts(px, py, r * 0.42);
      fillPoly(ctx, pool, '#101408', 0.95 * gr);
      ctx.globalCompositeOperation = 'lighter'; // the pool's faint glow
      strokeArc(ctx, px, py, r * 0.42, 0, TAU, Math.max(1, 1.6 * S), '#b8e880', 0.35 * gr, true);
      ctx.globalCompositeOperation = 'source-over';
    } else if (obj === 'geodeGate') { // a geode cross-section: inward crystal spikes around a dark well
      const rot = t * 0.2;
      const rock = discPts(px, py, r * 0.95);
      fillPoly(ctx, rock, '#241636', 0.95 * gr);
      strokePoly(ctx, rock, Math.max(1, 2.5 * S), '#140a20', 0.9 * gr);
      for (let i = 0; i < 10; i++) { // the inward-pointing spikes
        const a = rot + (i / 10) * TAU;
        const L = r * (0.45 + 0.1 * Math.sin(i * 1.7));
        const bx = px + Math.cos(a) * r * 0.88, by = py + Math.sin(a) * r * 0.88;
        const tx = px + Math.cos(a) * (r * 0.88 - L), ty = py + Math.sin(a) * (r * 0.88 - L);
        const ox = -Math.sin(a) * r * 0.16, oy = Math.cos(a) * r * 0.16;
        fillPoly(ctx, [[bx + ox, by + oy], [bx - ox, by - oy], [tx, ty]], i % 2 ? '#9a6ad0' : '#b888e8', 0.9 * gr);
      }
      const well = discPts(px, py, r * 0.3);
      fillPoly(ctx, well, '#0c0614', 0.95 * gr);
      corePx(ctx, px, py, r * 0.1, '#c8a0f0', 0.6 * gr);
    } else if (obj === 'gearGate') { // a large rotating gear with a dark center hole — descend through the core
      const rot = -t * 0.3;
      const R = r * 0.95;
      for (let k = 0; k < 12; k++) { // the teeth
        const a = rot + (k / 12) * TAU;
        line(ctx, px + Math.cos(a) * R * 0.88, py + Math.sin(a) * R * 0.88,
          px + Math.cos(a) * R * 1.15, py + Math.sin(a) * R * 1.15, Math.max(2, 5 * S), '#8a7050', 0.9 * gr);
      }
      fillPoly(ctx, discPts(px, py, R), '#5a5044', 0.95 * gr);
      strokePoly(ctx, discPts(px, py, R), Math.max(1, 2.5 * S), '#2e2822', 0.9 * gr);
      for (let k = 0; k < 6; k++) { // the spokes
        const a = rot + (k / 6) * TAU;
        line(ctx, px + Math.cos(a) * R * 0.5, py + Math.sin(a) * R * 0.5,
          px + Math.cos(a) * R * 0.86, py + Math.sin(a) * R * 0.86, Math.max(1.5, 3.5 * S), '#6a5a44', 0.85 * gr);
      }
      fillPoly(ctx, discPts(px, py, R * 0.45), '#0c0a08', 0.98 * gr); // the dark center hole
      strokePoly(ctx, discPts(px, py, R * 0.45), Math.max(1, 2 * S), '#6a5a44', 0.8 * gr);
      corePx(ctx, px, py, r * 0.08, '#e8a848', 0.8 * gr);
    } else if (obj === 'inkGate') { // the descent: an ink ring brushed onto the page
      // inkwell v2 (R46): a dry-brush ring — 3 offset arcs, each with an
      // open end (the brush lifted) — around a dark ink pool; the page
      // shows through the centre as the "down".
      const rot = t * 0.4;
      for (const [off, w, g] of [[-0.09, r * 0.30, 0.7], [0, r * 0.24, 0.5], [0.09, r * 0.17, 0.9]]) {
        strokeArc(ctx, px, py, r * (0.78 + off), rot + g * 0.6, rot + TAU - g * 0.4, Math.max(1.5, w), '#16121c', 0.9 * gr);
      }
      fillPoly(ctx, discPts(px, py, r * 0.5), '#16121c', 0.9 * gr); // the ink pool
      corePx(ctx, px, py, r * 0.16, '#e8dfc8', 0.9 * gr);          // the page through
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
    } else if (pk.object === 'chalkStick') { // a piece of chalk: a short stick with a broken end
      const body = roundedRectPts(x, y, r * 1.7, r * 0.7, r * 0.15, t * 0.3);
      fillPoly(ctx, body, col); strokePoly(ctx, body, Math.max(0.75, S), edge);
      fillPoly(ctx, triPts([x - r * 0.85, y - r * 0.35], [x - r * 1.1, y], [x - r * 0.85, y + r * 0.35]), mixHex(col, '#000000', 0.4));
      corePx(ctx, x - r * 0.3, y - r * 0.15, r * 0.18, '#ffffff');
    } else if (pk.object === 'cactusFruit') { // a cactus fruit: a small pad with a stem + spine dots
      line(ctx, x, y - r * 0.7, x, y - r * 1.2, Math.max(0.75, S), mixHex(col, '#000000', 0.3));
      const body = discPts(x, y, r * 0.9);
      fillPoly(ctx, body, col); strokePoly(ctx, body, Math.max(0.75, S), edge);
      for (const [ox, oy] of [[-0.3, -0.2], [0.3, -0.1], [0, 0.3]])
        corePx(ctx, x + ox * r, y + oy * r, r * 0.07, mixHex(col, '#000000', 0.5), 0.9);
      corePx(ctx, x - r * 0.3, y - r * 0.3, r * 0.25, '#ffffff');
    } else if (pk.object === 'nutrientDrop') { // a nutrient drop: a teardrop with a gloss
      fillPoly(ctx, triPts([x, y - r * 0.95], [x - r * 0.55, y + r * 0.1], [x + r * 0.55, y + r * 0.1]), col);
      const body = discPts(x, y + r * 0.15, r * 0.8);
      fillPoly(ctx, body, col); strokePoly(ctx, body, Math.max(0.75, S), edge);
      corePx(ctx, x - r * 0.25, y, r * 0.25, '#ffffff');
    } else if (pk.object === 'cometShard') { // a comet shard: a gold shard with a streaking tail
      line(ctx, x - r * 0.5, y + r * 0.3, x - r * 1.8, y + r * 1.1, Math.max(0.75, S), mixHex(col, '#ffffff', 0.3), 0.6);
      const pts = starPts(x, y, 4, r * 1.05, r * 0.4, t * 0.5);
      fillPoly(ctx, pts, col); strokePoly(ctx, pts, Math.max(0.75, S), edge);
      corePx(ctx, x, y, r * 0.25, '#ffffff');
    } else if (pk.object === 'stormDrop') { // a collected drop: a pale teardrop with a gloss
      fillPoly(ctx, triPts([x, y - r * 0.95], [x - r * 0.55, y + r * 0.1], [x + r * 0.55, y + r * 0.1]), col);
      const body = discPts(x, y + r * 0.15, r * 0.8);
      fillPoly(ctx, body, col); strokePoly(ctx, body, Math.max(0.75, S), edge);
      corePx(ctx, x - r * 0.25, y, r * 0.28, '#ffffff');
    } else if (pk.object === 'glowMushroom') { // a small mushroom: stem + a GLOWING cap rim (the pickup channel is the glow)
      const stem = roundedRectPts(x, y + r * 0.35, r * 0.45, r * 0.75, r * 0.2);
      fillPoly(ctx, stem, mixHex(col, '#ffffff', 0.4));
      strokePoly(ctx, stem, Math.max(0.75, 0.8 * S), mixHex(col, '#000000', 0.3), 0.8);
      ctx.beginPath(); ctx.ellipse(x, y + r * 0.15, r * 1.1, r * 0.75, 0, Math.PI, TAU); ctx.closePath(); // the cap dome
      ctx.fillStyle = withAlpha(col, 1); ctx.fill();
      ctx.strokeStyle = withAlpha(edge, 0.9); ctx.lineWidth = Math.max(0.75, S); ctx.stroke();
      ctx.globalCompositeOperation = 'lighter'; // the glowing rim
      ctx.strokeStyle = withAlpha('#f4ffc8', 0.75);
      ctx.lineWidth = Math.max(1, 1.8 * S);
      ctx.beginPath(); ctx.ellipse(x, y + r * 0.15, r * 1.12, r * 0.77, 0, Math.PI, TAU); ctx.stroke();
      corePx(ctx, x, y - r * 0.05, r * 0.3, '#f8ffd8');
      ctx.globalCompositeOperation = 'source-over';
    } else if (pk.object === 'gemSliver') { // a small faceted sliver, bright
      const pts = starPts(x, y, 4, r * 1.15, r * 0.45, t * 0.5 + 0.4);
      fillPoly(ctx, pts, col); strokePoly(ctx, pts, Math.max(0.75, S), edge);
      // R59.12 (device bug): the third facet vertex was [x, r*0.2] — an ABSOLUTE
      // screen y (≈2px), not y + r*0.2. The "bright facet" triangle was a needle
      // from the top of the screen to the star: every Geode mote hung on a full-
      // height vertical line. (Player: "the motes have a huge vertical coming
      // off them — they disappear when I collect them.")
      fillPoly(ctx, triPts([x, y - r * 0.95], [x + r * 0.45, y], [x, y + r * 0.2]), mixHex(col, '#ffffff', 0.5), 0.8); // the bright facet
      corePx(ctx, x - r * 0.15, y - r * 0.2, r * 0.22, '#ffffff');
    } else if (pk.object === 'oilDrop') { // a glossy amber drop — the foundry's lifeblood
      fillPoly(ctx, triPts([x, y - r * 0.9], [x - r * 0.5, y + r * 0.15], [x + r * 0.5, y + r * 0.15]), col);
      const body = discPts(x, y + r * 0.2, r * 0.78);
      fillPoly(ctx, body, col); strokePoly(ctx, body, Math.max(0.75, S), edge);
      corePx(ctx, x - r * 0.22, y + r * 0.05, r * 0.26, '#ffffff');
      corePx(ctx, x + r * 0.2, y + r * 0.4, r * 0.12, '#ffffff', 0.7); // the second gloss (oil sheen)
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
    const waiting = g.portals.length > 0; // the Warden is dead: the waiting room
    let portalAngle = null;
    if (waiting) {
      // R57 forked: the pulse eases onto the NEAREST gate (the one the
      // player is walking to), not an average of two directions.
      let best = null, bd = Infinity;
      for (const pt of g.portals) {
        const d = (pt.x - g.player.x) ** 2 + (pt.y - g.player.y) ** 2;
        if (d < bd) { bd = d; best = pt; }
      }
      portalAngle = Math.atan2(best.y - arena.y, best.x - arena.x);
    }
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
  glow(x, y, r, color, alpha, add = true) {
    const ctx = this.ctx;
    r = Math.max(r * this.ss, 0.5);
    // b59.121: `add=false` draws the SAME sprite with normal blending —
    // additive light clamps on bright floors (inkwell's cream paper is
    // already near-white in R; a red halo would vanish into it), while
    // source-over reads the same red on cream paper and dark floors alike.
    ctx.globalCompositeOperation = add ? 'lighter' : 'source-over';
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

  // QA b44 B1: makeTiles() now returns thunks — a tile's canvas is baked
  // the first time ITS world is drawn (title screen pays for one world's
  // ~2-3 tiles, not all 43). A world transition's flash covers the bake.
  tileFor(name) {
    if (!this._tileCache) this._tileCache = Object.create(null);
    let cv = this._tileCache[name];
    if (!cv) { cv = this.tiles[name](); this._tileCache[name] = cv; }
    return cv;
  }
  // b59.178 (device: "noticeable slow down at d11"): the STATIC background
  // stack — the base fill + two centre glows (under the tiles) and the
  // vignette (over them) — is a pure function of (theme, depth, W, H, dpr);
  // the camera never touches it. Drawing it as 3 full-canvas
  // createRadialGradient fills per frame cost ~28ms of the ~70ms d11 frame
  // on the CPU rasterizer (profile probe: bggrad-probe.html); the bake turns
  // each into a full-canvas BLIT. The base bake is opaque and the blit 1:1
  // (probe-verified pixel-identical); the vignette's semi-transparent blit
  // shifts the edges ~1-2 levels through 8-bit premultiplied storage — the
  // player ruled that fine (perf is the goal). The abyss breath is the same
  // idea: the gradient baked at alpha 1, drawn with globalAlpha = base*(1+p)
  // — the exact alpha the old code used. The bake cost lands once per world
  // transition / resize, behind the descent flash.
  ensureBgBakes(W, H) {
    const g = this.game;
    const key = `${g.theme}|${g.depth}|${W}x${H}@${this.dpr}`;
    if (this._bgBakes && this._bgBakes.key === key) return this._bgBakes;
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
    const cx = W / 2, cy = H / 2;
    const bake = (fn) => {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(W * this.dpr));
      c.height = Math.max(1, Math.round(H * this.dpr));
      const b = c.getContext('2d');
      b.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      fn(b, W, H, cx, cy);
      return c;
    };
    const base = bake((b, w, h, cxx, cyy) => {
      b.fillStyle = bg0; b.fillRect(0, 0, w, h);
      let gr = b.createRadialGradient(cxx, cyy, 0, cxx, cyy, Math.max(w, h) * 0.62);
      gr.addColorStop(0, bg1); gr.addColorStop(1, 'rgba(0,0,0,0)');
      b.fillStyle = gr; b.fillRect(0, 0, w, h);
      const dc = g.depthColor();
      gr = b.createRadialGradient(cxx, cyy, 0, cxx, cyy, Math.max(w, h) * 0.55);
      gr.addColorStop(0, withAlpha(dc, 0.09)); gr.addColorStop(1, 'rgba(0,0,0,0)');
      b.fillStyle = gr; b.fillRect(0, 0, w, h);
    });
    // b59.178: the vignette is baked too. A semi-transparent blit round-
    // trips through 8-bit premultiplied storage and shifts the edges ~1-2
    // levels (probe: max 4/channel-sum per px) — the player ruled that fine
    // (performance is the goal, not the pixel check), so it joins the bake.
    const vign = bake((b, w, h, cxx, cyy) => {
      const gr = b.createRadialGradient(cxx, cyy, Math.min(w, h) * 0.3, cxx, cyy, Math.max(w, h) * 0.75);
      gr.addColorStop(0, 'rgba(0,0,0,0)');
      gr.addColorStop(1, withAlpha(env.vign || '#000000', 0.55));
      b.fillStyle = gr; b.fillRect(0, 0, w, h);
    });
    let pulse = null;
    const beat = BEATS[g.theme];
    if (beat && beat.pulse) {
      const pc = mixHex(hslHex(tw.hue, 0.9, 0.62), '#000000', 0.4);
      pulse = bake((b, w, h, cxx, cyy) => {
        const gr = b.createRadialGradient(cxx, cyy, 0, cxx, cyy, Math.max(w, h) * 0.7);
        gr.addColorStop(0, withAlpha(pc, 1));
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        b.fillStyle = gr; b.fillRect(0, 0, w, h);
      });
    }
    this._bgBakes = { key, base, vign, pulse };
    return this._bgBakes;
  }

  drawBackground(W, H, camX, camY) {
    const ctx = this.ctx;
    const g = this.game;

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
    // b59.178: the static base (fill + two centre glows) is a baked blit —
    // the same stops the old per-frame gradient fills used (see ensureBgBakes)
    const bk = this.ensureBgBakes(W, H);
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(bk.base, 0, 0, W, H);

    // Ground structure (R41): the world's precomputed tiles. b59.22: the
    // whole stack is the SOLID FLOOR — every layer at z = 1.0 (world speed,
    // the 1:1 reference the player stands on), the soft far dust band
    // (BG_MOTES, z 0.15-0.5) is the only slower layer. Scaled by bs like
    // the motes (R26 phone
    // parity); `vis` is the small-screen compensation (×1.5 at the 360px
    // band, ×1.0 on PC): small screens lose contrast + AA coverage, so the
    // ground's alpha pays for it the way the text floors do.
    const bs = Math.max(0.5, Math.min(1, W / 1920));
    const vis = 1 + (1 - bs);
    if (!this.tiles) this.tiles = makeTiles();
    for (const L of env.ground) {
      const tile = this.tileFor(L.tile);
      // b59.22 (QA MINOR M1): the layer's flip separator — an exact 32-bit
      // name mix. The whole stack sits at z = 1.0, so the tile NAME is the
      // only layer separator (same-s pairs: frost geode+fern, inkwell
      // paper+blots, circuit chipGlow+anchors). Double multiply rounded past
      // 2^53 and zeroed the low bits the flip reads; the murmur3 fmix32
      // finalizer carries every name bit into the low bits, and Math.imul
      // keeps the fold exact int32. Computed once per layer (it is constant).
      let tseed = 7;
      for (const ch of L.tile) tseed = Math.imul(tseed, 31) + ch.charCodeAt(0) | 0;
      tseed ^= tseed >>> 16; tseed = Math.imul(tseed, 0x7feb352d); tseed ^= tseed >>> 15;
      const s = L.s * bs;
      // b59.27 (player, device ×2: "the floor moves faster than the player"):
      // the world scrolls at `vs` screen-px per world unit (sx below), so a
      // layer's offset must be camX * L.z * VS — the old formula (no vs) was
      // right on PC (vs = 1) but on a phone (vs ≈ 0.36) the floor texture
      // outran the world by 1/vs ≈ 2.8×. The z=1 floor is now truly 1:1
      // everywhere; the far layers keep their z-ratio parallax at true speed.
      const vs = this.vs || 1;
      const tx = camX * L.z * vs + this.bgTime * L.drift[0];
      const ty = camY * L.z * vs + this.bgTime * L.drift[1];
      const ox = ((tx % s) + s) % s;
      const oy = ((ty % s) + s) % s;
      ctx.globalCompositeOperation = L.add ? 'lighter' : 'source-over';
      // Clamp: the canvas spec IGNORES a globalAlpha set outside [0,1] (the
      // attribute keeps its PREVIOUS value) — on the phone vis=1.5 pushed the
      // inkwell wash (0.85) to 1.275 and it silently drew at the grain
      // layer's 0.105: the study's ink blots washed out to flat brown.
      ctx.globalAlpha = Math.min(1, L.alpha * vis);
      const nx = Math.ceil(W / s) + 1, ny = Math.ceil(H / s) + 1;
      // b44 player fold: the repeated tile read as a VISIBLE GRID (the same
      // gas giant / cactus pair / equation on an exact lattice). Each world
      // tile cell gets a deterministic variant — up to 4 flips about its
      // centre — so no two neighbours show the same arrangement.
      // R59.1 (device: "the tile flipping bug — tiles should never flip
      // while onscreen"): the flip is pinned to the WORLD cell, and cell ix
      // always shows world tile ix + floor(tx/s) (its left edge sits exactly
      // on that tile boundary, for every camera position). The b44 index
      // (ix + floor(-ox/s)) was the sub-tile BORROW — 0 or -1 — with the
      // tile COUNT missing: the hash drifted by one every time the content
      // slid a whole tile, so every visible tile snapped to a new mirror
      // state mid-screen (the garden's flower field shuffled in view every
      // ~6s of descent). floor(tx/s) makes the index constant per content
      // region across all camera positions: a tile's flip never changes
      // while it is on screen.
      const wx = Math.floor(tx / s), wy = Math.floor(ty / s);
      for (let ix = 0; ix < nx; ix++) {
        for (let iy = 0; iy < ny; iy++) {
          const h = (Math.imul(ix + wx, 374761393) + Math.imul(iy + wy, 668265263) + Math.imul(tseed, 1013904223)) | 0;
          const v = (Math.imul(h ^ (h >>> 13), 1274126177) ^ (h >>> 16)) >>> 0;
          const fx = (v & 1) ? -1 : 1;
          let fy = ((v >>> 1) & 1) ? -1 : 1;
          // b59.49 (device: "the cactuses sometimes are upside down"): the
          // saguaro's arm tips point UP, so a vertical flip or 180° rotation
          // drew it head-down. `mflip` layers keep the horizontal mirror and
          // pin fy = 1. The cacti field stays un-locked: the mirror moves the
          // pair to a new arrangement, and the per-cell `jit` keeps varying.
          if (L.mflip) fy = 1;
          // R46 vflip (numbers equations + inkwell blots, AC b45 fold): the
          // hash roll gave the two visible rows the SAME flip, so the frame
          // showed the same arrangement a tile-height apart — a lockable
          // content period. vflip inverts fy on odd WORLD rows, which
          // deterministically breaks that roll (the frame's rows now differ)
          // and ties the flip to row parity so it can't re-lock on the same
          // rows. HONEST SCOPE (QA b46): adjacent rows' base bits are
          // independent (avalanche hash), so an adjacent-row MATCH remains
          // possible at P=1/2 — vflip only reshuffles which hash rolls
          // match. What keeps a repeat out of a single frame is the
          // oversized layer (s > frame height): any match is ≥ one
          // frame-travel away. Seam-exact either way: the bakes are
          // margin-contained / torus-exact, so a mirrored edge shows the
          // same (empty) content across the seam. Travels with the content
          // (the row index changes exactly when the content slides a tile).
          if (L.vflip && ((iy + wy) & 1)) fy = -fy;
          // b44 follow-up (FE folds #2/#3 + coordinator): a MIRROR cannot
          // break a small-N object lattice — a cactus PAIR mirrors onto the
          // same pair, a plate cluster onto the same cluster. `jit` layers
          // also get a per-cell POSITIONAL offset from the same world-cell
          // hash (travels with the content, no popping, stable under
          // camera motion). Seam-safe: the offset stays inside the bake's
          // content margin, so content never crosses a cell seam.
          let jx = 0, jy = 0;
          if (L.jit) {
            jx = (((v >>> 3) & 0xff) / 255 * 2 - 1) * L.jit;
            jy = (((v >>> 11) & 0xff) / 255 * 2 - 1) * L.jit;
          }
          const dx = ix * s - ox + jx, dy = iy * s - oy + jy;
          // Re-shoot catch: a per-cell ZOOM-IN was tried to also break the
          // lattice on centre-symmetric bakes (mirrored fractal bands), but
          // any scale > 1 steps the fractal band's position across the seam
          // into visible lines (probe-confirmed at 10% AND 5%; the symmetric
          // tiles keep their R41-approved look, which the player has never
          // flagged). Flip-only is seam-exact: a mirrored cell shows
          // tile(S) where the neighbour shows tile(0), and the bakes are
          // torus-safe, so the wrap step across a seam is exactly 0.
          // R44 re-shoot fold: `noflip` layers (continuous mottle) must not
          // be mirrored — flipping a smooth field creates a visible fold
          // line on the cell seam (candyFudge caught it); the flip only
          // earns its keep on discrete object fields.
          if (L.noflip || (fx === 1 && fy === 1)) ctx.drawImage(tile, dx, dy, s, s);
          else {
            ctx.save(); ctx.translate(dx + s / 2, dy + s / 2); ctx.scale(fx, fy);
            ctx.drawImage(tile, -s / 2, -s / 2, s, s); ctx.restore();
          }
        }
      }
    }
    ctx.globalAlpha = 1;

    // parallax dust. Screen-space, so it scales with the screen (bs) to keep
    // its PC subtlety on phones (playtest b19). Radius floored at 2.8 (pre-ss)
    // so the smallest mote is a soft ~2px dust disc on the 360px band instead
    // of a 1px hard dot (R37). Color/alpha are the world's (R41): dust peaks
    // at 4-8 ΔL on every base — present, never pickup-shaped.
    // b59.27: same world-lock for the dust — the far band moves at m.z of
    // the WORLD's screen speed (× vs), not at m.z of raw world units
    const mvs = this.vs || 1;
    for (const m of BG_MOTES) {
      const px = ((m.x * W - camX * m.z * mvs) % W + W) % W;
      const py = ((m.y * H - camY * m.z * mvs) % H + H) % H;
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
        // b59.178: the breath is the baked gradient (alpha 1) drawn at
        // globalAlpha = base*(1+p) — alpha-only scaling, exact.
        ctx.globalAlpha = beat.pulse.base * (1 + p);
        ctx.drawImage(bk.pulse, 0, 0, W, H);
        ctx.globalAlpha = 1;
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
        } else if (g.theme === 'desert') { // a tumbleweed: a spiky ball rolling (roll = distance/radius)
          const R = Math.max(b.r * bs, 3);
          const roll = (b.vx * this.bgTime) / (b.r * bs) + b.ph;
          ctx.globalCompositeOperation = 'source-over';
          ctx.save(); ctx.translate(px, py + Math.sin(this.bgTime * 3 + b.ph) * 1.5 * bs); ctx.rotate(roll);
          ctx.strokeStyle = withAlpha(beat.color, b.a);
          ctx.lineWidth = Math.max(0.75, 1.3 * bs);
          ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.stroke();
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * TAU;
            ctx.beginPath();
            ctx.moveTo(Math.cos(a) * R * 0.3, Math.sin(a) * R * 0.3);
            ctx.lineTo(Math.cos(a) * R * 1.25, Math.sin(a) * R * 1.25);
            ctx.stroke();
          }
          ctx.restore();
        } else if (g.theme === 'space') { // solar wind: a faint streak flowing along the wind
          const fl = 0.5 + 0.5 * Math.sin(this.bgTime * b.fl * TAU + b.ph);
          const L = b.len * bs * (0.6 + 0.4 * fl);
          const m = Math.hypot(b.vx, b.vy) || 1;
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = withAlpha(beat.color, b.a * (0.5 + 0.5 * fl) * vis);
          ctx.lineWidth = Math.max(0.75, 1.2 * bs);
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px - (b.vx / m) * L, py - (b.vy / m) * L);
          ctx.stroke();
        } else if (g.theme === 'numbers') { // chalk dust: a tiny solid tick falling with the drift
          // b44 QA M1: solid, no halo — the object worlds carry no beat glow.
          const fl = 0.5 + 0.5 * Math.sin(this.bgTime * b.fl * TAU + b.ph);
          ctx.globalCompositeOperation = 'source-over';
          ctx.strokeStyle = withAlpha(beat.color, b.a * (0.5 + 0.5 * fl) * vis);
          ctx.lineWidth = Math.max(1, 1.4 * bs);
          const m2 = Math.hypot(b.vx, b.vy) || 1, L2 = (2.5 + b.r) * bs;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px - (b.vx / m2) * L2, py - (b.vy / m2) * L2);
          ctx.stroke();
        } else if (g.theme === 'microbe') { // a spore: a solid dot through the agar, no halo
          const fl = 0.5 + 0.5 * Math.sin(this.bgTime * b.fl * TAU + b.ph);
          ctx.globalCompositeOperation = 'source-over';
          fillPoly(ctx, discPts(px, py, Math.max(b.r * bs, 1.2)), beat.color, b.a * (0.5 + 0.5 * fl) * vis);
        } else if (g.theme === 'storm') { // rain: steep short streaks; ~10% of seeds are lightning bolts
          if (b.bolt) {
            // a sin^4 flash window (the starlight comet pattern) reveals a
            // jagged FILLED polygon bolt (AC directive: a polygon, not a
            // glow stroke) + a white core along the centreline
            const gl = Math.pow(Math.max(0, Math.sin(Math.PI * this.bgTime / b.gl + b.ph)), 4);
            if (gl > 0.004) {
              ctx.globalCompositeOperation = 'lighter';
              const n = 4, wdt = 2.8 * bs * (0.4 + 0.6 * gl);
              let X = px, Y = py - 52 * bs;
              const verts = [];
              for (let k = 0; k < n; k++) {
                X += (k % 2 ? -1 : 1) * (8 + 8 * Math.abs(Math.sin(b.ph * 7 + k * 2.1))) * bs
                  + 5 * bs * Math.sin(b.ph * 3 + k);
                Y += (11 + 3 * Math.sin(b.ph * 5 + k * 1.3)) * bs;
                verts.push([X, Y]);
              }
              const pts = [[px - wdt, py - 52 * bs], [px + wdt, py - 52 * bs]];
              for (const [vx, vy] of verts) pts.push([vx + wdt, vy], [vx - wdt, vy]);
              fillPoly(ctx, pts, '#dceeff', 0.85 * gl);
              let x0 = px, y0 = py - 52 * bs;
              for (const [vx, vy] of verts) {
                line(ctx, x0, y0, vx, vy, Math.max(0.8, 1.3 * bs * gl), '#ffffff', 0.8 * gl, true);
                x0 = vx; y0 = vy;
              }
            }
          } else {
            const m = Math.hypot(b.vx, b.vy) || 1;
            ctx.globalCompositeOperation = 'lighter';
            ctx.strokeStyle = withAlpha(beat.color, b.a * vis);
            ctx.lineWidth = Math.max(0.75, 1.1 * bs);
            ctx.beginPath(); ctx.moveTo(px, py);
            ctx.lineTo(px - (b.vx / m) * b.len * bs, py - (b.vy / m) * b.len * bs); ctx.stroke();
          }
        } else if (g.theme === 'swamp') { // fireflies: meandering glow specks — the campaign's only GLOW beat
          const mx = Math.sin(this.bgTime * b.sf * TAU + b.ph) * b.sw * bs;
          const my = Math.cos(this.bgTime * b.sf * 0.77 * TAU + b.ph * 1.3) * b.sw * 0.7 * bs;
          const fl = 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(this.bgTime * b.fl * TAU * 2 + b.ph), 2);
          ctx.globalCompositeOperation = 'lighter';
          this.glow(px + mx, py + my, Math.max(b.r * bs * 3.2, 3), beat.color, b.a * fl * vis);
          corePx(ctx, px + mx, py + my, Math.max(b.r * bs, 1.2), '#f8ffc8', b.a * (0.5 + 0.5 * fl) * vis);
        } else if (g.theme === 'crystal') { // glints: drifting 4-pt sparkles, twinkling (the "sparkling" beat)
          const tw = Math.pow(0.5 + 0.5 * Math.sin(this.bgTime * b.fl * TAU + b.ph), 3);
          if (tw > 0.01) {
            ctx.globalCompositeOperation = 'lighter';
            fillPoly(ctx, starPts(px, py, 4, b.ro * bs * (0.7 + 0.5 * tw), b.ro * 0.28 * bs, b.rot + this.bgTime * 0.2),
              beat.color, b.a * tw * vis);
            corePx(ctx, px, py, Math.max(0.6, b.ro * 0.16 * bs), '#ffffff', b.a * tw * vis);
          }
        } else if (g.theme === 'mecha') { // sparks: falling weld sparks — short bright streaks, fast flicker
          const fl = 0.3 + 0.7 * Math.pow(0.5 + 0.5 * Math.sin(this.bgTime * b.fl * TAU * 3 + b.ph), 2);
          const m = Math.hypot(b.vx, b.vy) || 1;
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = withAlpha(beat.color, b.a * fl * vis);
          ctx.lineWidth = Math.max(0.75, 1.3 * bs);
          ctx.beginPath(); ctx.moveTo(px, py);
          ctx.lineTo(px - (b.vx / m) * b.len * bs, py - (b.vy / m) * b.len * bs); ctx.stroke();
          corePx(ctx, px, py, Math.max(0.8, 1.4 * bs), '#fff0c8', b.a * fl * vis);
        } else { // ember / abyss: soft rising/sinking speck
          const fl = 0.5 + 0.5 * Math.sin(this.bgTime * b.fl * TAU + b.ph);
          this.glow(px, py, Math.max(b.r * bs, 1.5), beat.color, b.a * (0.4 + 0.6 * fl) * vis);
        }
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    // Edge vignette, tinted by the world (R41): the pocket of light sits on
    // top of the base, so the edges fall toward the world's own dark, not
    // neutral black (probe base-edge L* 3-12 per world). b59.178: baked blit
    // (see ensureBgBakes — the player ruled the ~1-2 level premultiplied
    // shift acceptable for the perf win).
    ctx.drawImage(bk.vign, 0, 0, W, H);
  }

  // b59.32 Simulacrum (FE P0-1): `tint` re-skins one drawn body — the
  // echo wears the card's mint so two worms read as TWO at phone scale
  // (same hue at lower alpha was invisible at 9px centre-to-centre).
  // The tint mixes every body colour toward the target; the shape, the
  // halo language, and the meter read are unchanged.
  // b59.112 (device: "having two spotlights flicker is too bright" + "the
  // copy is a different colour"): the swamp's ground pools paint as a
  // PRE-PASS — every lit pool goes down BEFORE any body is drawn. The old
  // order (pool → main body → pool → echo body) let the echo's 700+px
  // additive pool repaint over the MAIN beetle, washing it gold. Now each
  // body stays the dark beetle its own pool is meant to frame. The pools
  // are also DIMMER (center 0.38+0.18g → 0.26+0.12g) — one pool was a
  // lantern, two in-phase flickers were a strobe — and the echo breathes
  // HALF A CYCLE out of phase with the main (ph = π), so the two lanterns
  // never peak at the same instant.
  drawSwampPools(g, sx, sy) {
    if (this.game.theme !== 'swamp') return;
    const ctx = this.ctx, S = this.ss;
    const p = g.player;
    const glowFrac = g.glow / g.glowCap();
    const bodies = [];
    if (p.absentT <= 0) bodies.push({ x: p.x, y: p.y, r: p.radius, ph: 0 });
    if (p.echo && p.echo.alive) bodies.push({ x: p.echo.x, y: p.echo.y, r: p.radius, ph: Math.PI });
    for (const b of bodies) {
      const x = sx(b.x), y = sy(b.y);
      const lp = 0.6 + 0.4 * Math.sin(this.bgTime * 5 + 1 + b.ph);
      const pr = b.r * (52 + 30 * glowFrac) * S * (0.92 + 0.08 * lp);
      const pa = (0.75 + 0.25 * lp);
      const pg = ctx.createRadialGradient(x, y, 0, x, y, pr);
      pg.addColorStop(0, `rgba(255, 216, 92, ${(0.26 + 0.12 * glowFrac) * pa})`);
      pg.addColorStop(0.55, `rgba(255, 190, 58, ${(0.11 + 0.06 * glowFrac) * pa})`);
      pg.addColorStop(1, 'rgba(255, 170, 40, 0)');
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(x, y, pr, 0, TAU); ctx.fill();
      ctx.restore();
    }
  }

  drawPlayer(p, sx, sy, streakMult, glowFrac = 1, odOn = false, tint = null, ph = 0) {
    if (p.absentT > 0) return; // Remembered: the shattered worm doesn't exist
    const ctx = this.ctx;
    const S = this.ss; // world->screen scale
    const beacon = 1 + (streakMult || 0) * 0.95; // your glow swells as the streak builds
    const gl = 0.5 + 0.5 * glowFrac;              // the halo literally IS the meter
    const ga = 0.45 + 0.55 * glowFrac;            // and it dims as the fuel runs low
    // b57 (device, player call): the meter goes nameless — the association is
    // VISUAL, in two places at once. The bar turns white-hot gold at OVERDRIVE
    // (.glowfill.overdrive); at that same threshold the player's own bloom
    // (already "the meter") takes that exact white-hot color and breathes.
    // Bar = player = +20% reads as one system with no word for the resource.
    // (No ring: b53 retired rings from the protagonist — rings are the
    // Warden's threat vocabulary. A bloom, not a circle.)
    const od = odOn; // b59.31: the sim's own verdict (a Bank-cap meter can sit "full-ish" below the old ratio)
    const odC = '#fff3c4'; // the bar's OVERDRIVE colour — the shared visual
    const odPulse = od ? 1 + 0.10 * Math.sin(this.bgTime * 6) : 1;
    // (R48: the dim recede — the dark-steel ghost blend, the gutter flicker —
    // is gone with the dim state. The halo is the meter, in every state.)
    // Skinned palette (R39): the world's version of you.
    const skp = this.skin.player || {};
    // b59.32: the echo's mint cut of the same skin (mix 0.7 toward it).
    const t = (c) => tint ? mixHex(c, tint, 0.7) : c;
    const pBody = t(skp.body || CFG.palette.player);
    const pCore = t(skp.core || CFG.palette.playerCore);
    const pHeart = t(skp.heart || '#fff6d8');
    const pHead = t(skp.head || '#ffffff');
    // R46 (inkwell v2): a player whose BODY is dark (THE INKWORM) still
    // owns the light — skin.player.bloom re-points the trail + segment
    // halos at the warm colour while the silhouette stays ink-dark.
    const pBloom = skp.bloom ? t(skp.bloom) : null;
    const bodyC = pBody;
    const coreC = pCore;
    const heartC = pHeart;
    const headC = pHead;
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
    const objSeg = ['gummy', 'star', 'square', 'fish', 'ladybug', 'hero', 'ant', 'sigma', 'lizard', 'ciliate', 'moon', 'wisp', 'firefly', 'shard', 'gearbot', 'inkworm', 'angler', 'spark'].includes(pshp.segShape);
    // b59.28 (player directive): the b57 screen-dependent head floor is
    // GONE. It inflated the player 1.4-1.9× on phones only, which broke the
    // R59.21 "Warden ≥ 1.5× the player" floor at phone scale (device: the
    // circuit's CPU read 1.39× — "did this test fail?" — yes: the probe
    // measures at PC scale, where the floor was inactive). The player is
    // now drawn at ONE global scale (CFG.player.drawScale, screen-
    // independent: the same ratio on every screen, so the size probe is
    // honest again). 1.5 draws a ~14px phone head (glow) / ~19px (object)
    // — clear of the b57 "too small to track" zone, without the cascade a
    // 9px-global (×1.93) would force. DRAW-only: hitbox stays 14.
    const pr = p.radius * (CFG.player.drawScale || 1);
    for (const t of p.trail) {
      const x = sx(t.x), y = sy(t.y);
      // R59.10 (device): "the light on player dash should be less intense
      // in general" — the dash trail is the dash's light (125 points/sec,
      // each a glow): the alpha drops ~35% (0.5 → 0.32 / 0.3 → 0.18) and
      // the radius 10% (3 → 2.7). The streak stays readable as motion, but
      // stops blinding the field around you.
      this.glow(x, y, pr * (objSeg ? 1.26 : 2.7) * beacon * gl * tailMul * odPulse, od ? odC : (pBloom || bodyC),
        Math.max(0, t.life / 0.35) * (objSeg ? 0.18 : 0.32) * ga);
    }
    // b59.147 Slipstream/Wake Current: the last dash's path is the CURRENT
    // — a fading wake line (the pull's visible source; frame-1 readable).
    // It lives as long as the wake and fades out over its final 1.2s.
    if (p.wakeTrail && p.slipT > 0 && this.game.apexChosen.slipstream === 'wakecurrent') { // b59.171 (device crash): `g` was draw()'s local, not in drawPlayer's scope — the b59.147 wake ref only threw once a Slipstream/Wake-Current player had a live dash wake (the && short-circuited otherwise)
      const tr = p.wakeTrail;
      const a = Math.min(1, p.slipT / 1.2) * 0.5 * ga;
      ctx.strokeStyle = withAlpha('#c8f4fb', a);
      ctx.lineWidth = Math.max(1.5, 5 * S);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sx(tr.x1), sy(tr.y1));
      ctx.lineTo(sx(tr.x2), sy(tr.y2));
      ctx.stroke();
    }
    const x = sx(p.x), y = sy(p.y);
    // b59.38 (myth): THE IDOL'S GAZE — rooted: the feet are stone for
    // rootT (a chalk-white root ring under the body, the numbers' own
    // palette; the dash is the break, so the ring is the counter's
    // affordance, not a punishment screen).
    if (p.rootT > 0) {
      const rp = 0.5 + 0.5 * Math.sin(this.bgTime * 10);
      ctx.strokeStyle = withAlpha('#f4f6ff', 0.7);
      ctx.lineWidth = Math.max(1, 2.5 * S);
      ctx.beginPath(); ctx.arc(x, y, pr * (1.5 + 0.15 * rp), 0, TAU); ctx.stroke();
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * TAU + 0.4;
        ctx.strokeStyle = withAlpha('#c9cede', 0.55);
        ctx.lineWidth = Math.max(1, 1.5 * S);
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * pr * 1.1, y + Math.sin(a) * pr * 1.1);
        ctx.lineTo(x + Math.cos(a) * pr * 1.9, y + Math.sin(a) * pr * 1.9);
        ctx.stroke();
      }
    }
    // b59.28 (FE): the Slipstream SIGNATURE — the +30% window wears a short
    // warm wake on the player's own channel (a boost you can't see is a
    // boost the player won't trust, and an untrusted card sits at level 1).
    // The wake is the dash's light language (same colour, dimmer — the dash
    // is the burst, the slip is the glide) and fades out over the window's
    // last 0.4s: gone the moment the speed is.
    if (p.slipT > 0) {
      const sp = Math.hypot(p.vx, p.vy);
      const k = Math.min(1, p.slipT / 0.4);
      if (sp > 20) {
        const nx = p.vx / sp, ny = p.vy / sp;
        const wc = od ? odC : (pBloom || bodyC);
        for (let i = 1; i <= 3; i++) {
          this.glow(x - nx * i * 13 * S, y - ny * i * 13 * S, pr * (1.7 - i * 0.35), wc,
            (0.24 - i * 0.05) * k * ga);
        }
      }
    }
    const inv = p.invuln > 0 && Math.floor(performance.now() / 60) % 2 === 0;
    // R42 fold: in the object worlds the invuln blink must BE a blink. At
    // 0.4 alpha the flat gold shape washes out into a cream glow dot (the
    // rim frames proved it) — the off-phase drops to ~0 so the player reads
    // as blinking solid, never as a permanent washed glow.
    const bodyA = inv ? (objSeg ? 0.1 : 0.4) : 1;

    // R54 PLAYER CALL (device): "if I'm a firefly then the point light we
    // ruled out earlier would actually make sense in this one instance" —
    // the b45 ruling stood AGAINST the light as a DEFAULT (every theme =
    // glowing blobs); this is the sanctioned per-theme exception, and the
    // player added: other themes may use it too, only when it makes thematic
    // sense. The firefly IS light: its lantern casts a pool on the mud. The
    // pool is on the GROUND (under the beetle, additive) — never on the body,
    // so the silhouette stays a beetle, not a ball of light. It breathes on
    // the lantern's phase and scales with the fuel (OVERDRIVE = wider pool —
    // the glow mechanic made visible in this one world).
    // (b59.112: the swamp ground pool moved to drawSwampPools — a pre-pass
    // that paints every pool before any body, so the echo's light can no
    // longer repaint the main beetle.)

    // b53 (FE b50 first-class finding): the streak ring is GONE. It was the
    // game's hazard shape — the Warden's charge telegraphs are rings, the
    // mid-cycle hazard code is a ring of dots — now also the reward signal on
    // top of the protagonist (“the threat vocabulary colliding with the
    // reward vocabulary… a trust leak in the opening world”). The streak
    // readout folds into the HUD's BEACON ×N label (which also inherits the
    // build-identity tint the ring carried); the player's own halo still
    // swells with the streak (beacon × gl below) — the reward stays readable,
    // off the hazard vocabulary.

    const fx = Math.cos(p.facing), fy = Math.sin(p.facing);
    const seg = [[0, 1.0], [9 * S, 0.72], [17 * S, 0.5]]; // head + two trailing segments
    for (let i = seg.length - 1; i >= 0; i--) {
      const [off, sc] = seg[i];
      const bx = x - fx * off, by = y - fy * off;
      const r = pr * sc; // b57: the minimum-size floor (hitbox untouched)
      // b45 BLOOM fold (FE R44 close: "a ball of light wearing a shape"):
      // the per-segment POINT halo (the 3.4× glow sprite) is gone — the
      // SILHOUETTE blooms instead: a zero-offset canvas shadow on the
      // shape's own fills hugs the outline (any shape: gummy, hero, sigma,
      // chip...). The bloom IS the fuel meter — radius and alpha scale
      // with beacon × gl exactly like the old halo did. Fallback (no
      // shadowBlur — pre-2013 engines): the old point glow, as shipped.
      const segA = Math.min(1, bodyA * (0.9 - i * 0.16) + streakMult * 0.25) * (objSeg ? 0.5 : 1) * ga;
      const segBloom = od ? odC : (pBloom || bodyC); // OVERDRIVE: the player blooms the bar's colour
      if (this.shadowOk) {
        ctx.shadowColor = withAlpha(segBloom, Math.min(1, segA / Math.max(0.001, bodyA)));
        ctx.shadowBlur = r * S * (objSeg ? 1.7 : 3.0) * beacon * gl * odPulse;
      } else {
        this.glow(bx, by, r * (objSeg ? 1.7 : 3.4) * beacon * gl * odPulse, segBloom, segA);
      }
      ctx.globalAlpha = bodyA;
      // shape.player.segShape (R41): frost's worm is CRYSTALLINE — diamond
      // segments instead of round ones (neon default: circles). Enlarged
      // (R41 FE): at 1/3 scale 0.95r read as the same white glow — the
      // points must stick out past the halo to say "diamond" in 5 seconds.
      if (pshp.segShape === 'diamond') this.star(bx, by, 4, r * 1.5, r * 0.8, this.bgTime * 0.6, i === 0 ? coreC : bodyC, bodyA);
      else if (pshp.segShape === 'splinter') {
        // R59.16 (AC fold): the last Frost↔Starlight rhyme axis was the
        // PLAYER — both wore the star world's symmetric silhouette (frost's
        // 4-point diamond vs starlight's 5-point star). Now frost's player
        // is FROST'S OWN form: a broken ice splinter — sharp leading tip,
        // a notched shatter tail. The warm "you" light stays (the hue
        // grammar is campaign-wide); only the form turns cold.
        const a = p.facing, c = Math.cos(a), s = Math.sin(a);
        const P = (lx, ly) => [bx + lx * c - ly * s, by + lx * s + ly * c];
        // b59.28 (scale-invariance guard): the splinter was the one player
        // shape drawn at world-unit size WITHOUT S (k = r·…), so it drew at
        // a CONSTANT SCREEN SIZE — 3× the campaign's phone scale (the b57
        // disease the player ordered retired). Every other branch sizes via
        // rPx = r·S (or the ×S primitives star/core): now the same.
        const k = r * S * (i === 0 ? 1.1 : 0.8);
        const sc = i === 0 ? coreC : bodyC;
        const pts = [[1.6, 0], [0.7, 0.5], [-0.35, 0.38], [-1.05, 0.6], [-0.9, 0.05], [-1.45, -0.5], [-0.35, -0.42], [0.85, -0.34]]
          .map(([lx, ly]) => P(lx * k, ly * k));
        fillPoly(ctx, pts, sc, bodyA);
        strokePoly(ctx, pts, Math.max(0.75, 1.1 * S), mixHex(sc, '#000000', 0.3), 0.85 * bodyA);
        // the bright leading facet (the light runs the front face)
        const fac = [[1.6, 0], [0.7, 0.5], [0.25, 0.18], [0.5, -0.22]].map(([lx, ly]) => P(lx * k, ly * k));
        fillPoly(ctx, fac, mixHex(sc, '#ffffff', 0.4), 0.8 * bodyA);
        if (i === 0) { const [fx0, fy0] = P(0.5 * k, 0); corePx(ctx, fx0, fy0, r * 0.22, '#ffffff'); }
        else corePx(ctx, bx - c * r * 0.3, by - s * r * 0.3, r * 0.15, sc, 0.7 * bodyA);
      }
      else if (objSeg) {
        // R42 object player shapes — THE GUMMY / THE COMET / THE PACKET.
        // The head (i===0) wears the identity at 1.35× so its silhouette
        // reaches well past the tight 1.7× rim; the trail wears it smaller.
        // R58.9 AC rework #6 (the faint-protagonist sweep): per-skin `bold`
        // lifts the HEAD only (the trail keeps its scale) so a washed-out
        // world's player is a BODY you can follow. DRAW-only: the sim
        // radius and every hitbox stay untouched.
        const rPx = r * S * (i === 0 ? 1.35 * (pshp.bold ?? 1) : 1);         // CSS px
        const segC = i === 0 ? coreC : bodyC;
        const segEdge = mixHex(segC, '#000000', 0.35);
        const t = this.bgTime;
        if (pshp.segShape === 'gummy') {                  // a lit gummy disc + gloss sticker
          // R42 fold (player: the gummy read as a blob of light): the disc
          // wears the player's GOLD BODY colour (the world design's "the
          // warm things are the player (gold)"), not the cream core — a
          // cream disc on a cream halo has no contrast. The light is the
          // core INSIDE the gummy, like the packet and the comet.
          // R59.21 (N.2 perceived floor): disc 1.45 → 1.3 (with bold 1.0) —
          // the gummy's drawn body was 68px wide, the 3rd-biggest player;
          // the enemy floor rises with it, so it trims back to a disc.
          const pr = 1 + 0.06 * Math.sin(t * 6 + i * 1.1); // soft squish
          const pts = discPts(bx, by, rPx * 1.3 * pr);
          fillPoly(ctx, pts, bodyC);
          strokePoly(ctx, pts, Math.max(0.75, 1.2 * S), mixHex(bodyC, '#000000', 0.35), 0.9);
          corePx(ctx, bx, by, rPx * 0.26 * pr, segC, 0.95); // the light inside (b45: an accent, the bloom carries the glow)
          corePx(ctx, bx - rPx * 0.35 * pr, by - rPx * 0.4 * pr, rPx * 0.2 * pr, '#ffffff', 0.95); // gloss
        } else if (pshp.segShape === 'star') {            // THE COMET — a flat gold 4-point star + a streaming tail
          // b49 (the "blue-circle player"): the head was filled with the cream
          // CORE and blew out to a white-hot circle at phone scale. Now the FLAT
          // gold shape is the read (R42 logic), the white is a tiny accent, and
          // a tapered streak streams back from the head so it reads as a moving
          // comet — distinct from frost's symmetric glowing white diamond.
          const pts = starPts(bx, by, 4, rPx * 2.2, rPx * 0.85, t * 0.8 + i * 0.5);
          fillPoly(ctx, pts, bodyC);
          strokePoly(ctx, pts, Math.max(0.75, 1.2 * S), mixHex(bodyC, '#000000', 0.35), 0.9);
          if (i === 0) {
            // R59.21 (N.2 perceived floor): the tail tip 3.1 → 2.3 — the
            // comet was 93px long, the longest player body in the campaign;
            // it still streams, just stops outrunning the arena's math.
            const a = p.facing, c = Math.cos(a), s = Math.sin(a);
            const st = triPts([bx - c * rPx * 1.2 - s * rPx * 0.7, by - s * rPx * 1.2 + c * rPx * 0.7],
              [bx - c * rPx * 1.2 + s * rPx * 0.7, by - s * rPx * 1.2 - c * rPx * 0.7],
              [bx - c * rPx * 2.3, by - s * rPx * 2.3]);
            fillPoly(ctx, st, withAlpha(bodyC, 0.5), 0.7);
            corePx(ctx, bx, by, rPx * 0.2, '#ffffff'); // tiny accent, not the body
          }
        } else if (pshp.segShape === 'fish') {           // THE FISH — b57 (device): a real fish
          // silhouette. The v1 body was a round disc — "looked like a balloon"
          // on the phone. Now: pointed snout, wide flank, forked tail. The
          // snout leads, so the worm reads as swimming, not rolling.
          // R58.9 AC rework #2b: the faintest protagonist in the grid —
          // "a faint pink wisp". The body was drawn at the segment radius;
          // now at 1.3× (snout 1.35r → 1.75r) with a bolder edge, so the
          // gold fish is a BODY you can track, not a wisp.
          // R59.21 (N.2 perceived floor): the fish was 204px long — a
          // needle whose sqrt(w*h) made the ocean's enemy floor
          // unreachable. It trims to a FISH (snout 1.35 → 0.9r, tail
          // 1.55 → 1.05r — still pointed, still wide-flanked), not a streak.
          const a = p.facing, c = Math.cos(a), s = Math.sin(a);
          const RF = rPx * 1.3;
          const P = (lx, ly) => [bx + lx * c - ly * s, by + lx * s + ly * c];
          // R59.21 AC directive (fresh-eyes, 3rd grid: "a pink-white wisp...
          // the only actor that genuinely loses its silhouette"): the body
          // above scaled ABSOLUTE screen coords by RF, so in-game the gold
          // silhouette drew at (bx·RF, by·RF) — off screen — and only the
          // eye + halo reached the head. Scale the LOCAL offset (the comet/
          // crystal pattern) so the gold fish lands on the head in every frame.
          const body = [[0.9, 0], [0.4, -0.58], [-0.5, -0.46], [-1.05, -0.6],
            [-0.7, -0.08], [-1.05, 0.6], [-0.5, 0.46], [0.4, 0.58]].map(([lx, ly]) => P(lx * RF, ly * RF));
          fillPoly(ctx, body, bodyC); strokePoly(ctx, body, Math.max(1, 1.6 * S), mixHex(bodyC, '#000000', 0.4), 0.95);
          if (i === 0) corePx(ctx, bx + c * RF * 0.6, by + s * RF * 0.6, rPx * 0.22, '#ffffff'); // the eye
        } else if (pshp.segShape === 'ladybug') {        // THE LADYBUG — R59.1 (device): "looked like a
          // button, and three balls of light turned while I moved". The
          // re-shoot found the real constraint: the trail segments are SMALL
          // (sc 0.72/0.5, 3-6px behind) while the head is the BIG segment —
          // a three-part beetle with a big elytra at the back can't exist.
          // So the beetle wears its whole identity on the head segment: the
          // big spotted ELYTRA with the dark head-cap + white eyes +
          // antennae up front; the small trail segments sit hidden under the
          // body and contribute only their trailing bloom (the light tail).
          // One beetle, not three buttons.
          const a = p.facing, c = Math.cos(a), s = Math.sin(a);
          const dark = mixHex(bodyC, '#000000', 0.6);
          if (i === 0) {                                  // elytra + head-cap (the whole beetle)
            const el = discPts(bx, by, rPx * 1.25);
            fillPoly(ctx, el, bodyC); strokePoly(ctx, el, Math.max(0.9, 1.4 * S), mixHex(bodyC, '#000000', 0.45), 0.95);
            // the wing seam, front to back
            line(ctx, bx + c * rPx * 1.2, by + s * rPx * 1.2, bx - c * rPx * 1.2, by - s * rPx * 1.2,
              Math.max(0.7, 1.1 * S), mixHex(bodyC, '#000000', 0.5), 0.85);
            const spot = mixHex(bodyC, '#000000', 0.6);  // 4 spots off the suture
            for (const [ax, lat] of [[-0.3, -0.8], [0.2, -0.55], [-0.6, 0.7], [0.05, 0.6]])
              corePx(ctx, bx + c * rPx * ax - s * rPx * lat, by + s * rPx * ax + c * rPx * lat, rPx * 0.2, spot, 0.95);
            // the head-cap: a dark disc at the front edge, white eyes, antennae
            const hc = discPts(bx + c * rPx * 0.75, by + s * rPx * 0.75, rPx * 0.55);
            fillPoly(ctx, hc, dark); strokePoly(ctx, hc, Math.max(0.6, 1.0 * S), mixHex(dark, '#000000', 0.4), 0.9);
            for (const off of [-1, 1])
              corePx(ctx, bx + c * rPx * 0.95 - s * off * rPx * 0.3, by + s * rPx * 0.95 + c * off * rPx * 0.3, rPx * 0.14, '#ffffff', 0.95);
            for (const off of [-1, 1])
              line(ctx, bx + c * rPx * 1.2 - s * off * rPx * 0.25, by + s * rPx * 1.2 + c * off * rPx * 0.25,
                bx + c * rPx * 1.8 - s * off * rPx * 0.5, by + s * rPx * 1.8 + c * off * rPx * 0.5,
                Math.max(0.5, 0.8 * S), dark, 0.9);
          } else if (i === 1) {                           // rear collar — under the body, its bloom is the tail glow
            const pr = discPts(bx, by, rPx * 1.2);
            fillPoly(ctx, pr, dark);
          } else {                                        // the tail tip
            const tl = discPts(bx, by, rPx);
            fillPoly(ctx, tl, withAlpha(bodyC, 0.85));
          }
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
        } else if (pshp.segShape === 'ant') {            // THE ANT — a bold 3-part bug: head+thorax, a fat abdomen, a stinger, 6 legs, 2 antennae
          // b49 (weakest tier): v1 was a single small disc + 2 thin legs — a weak dot at
          // phone scale. Now the 3 player segments ARE the ant's 3 body parts: head+thorax
          // (front, with 6 legs + 2 antennae + an eye), a fat abdomen (middle), a stinger (back).
          const a = p.facing, c = Math.cos(a), s = Math.sin(a);
          const edgeC = mixHex(bodyC, '#000000', 0.4);
          // R59.21 (N.2 perceived floor): the ant was 83px — the campaign's
          // widest player, and its crumb floor was unreachable. The body
          // parts trim (abdomen 1.35 → 1.1r, head 1.25 → 1.05r, legs
          // 1.6 → 1.35r, antennae 1.8 → 1.5r, stinger 1.7 → 1.45r) so the
          // COOKIE CHUNK crumbs can reach half of it.
          if (i === 1) {                                  // the abdomen — the fattest part
            const ab = discPts(bx, by, rPx * 1.1);
            fillPoly(ctx, ab, bodyC); strokePoly(ctx, ab, Math.max(0.75, 1.2 * S), edgeC, 0.9);
            corePx(ctx, bx - rPx * 0.3, by - rPx * 0.3, rPx * 0.22, segC, 0.85);
          } else if (i === 2) {                           // the stinger — a small triangle at the back
            const st = triPts([bx - c * rPx * 0.5, by - s * rPx * 0.5],
              [bx - c * rPx * 1.45, by - s * rPx * 1.45],
              [bx - c * rPx * 0.6 - s * rPx * 0.5, by - s * rPx * 0.6 + c * rPx * 0.5]);
            fillPoly(ctx, st, bodyC, 0.9); strokePoly(ctx, st, Math.max(0.6, 1.0 * S), edgeC, 0.85);
          } else {                                        // head + thorax (front)
            const body = discPts(bx, by, rPx * 1.05);
            fillPoly(ctx, body, bodyC); strokePoly(ctx, body, Math.max(0.75, 1.2 * S), edgeC, 0.9);
            for (const off of [-1, 1])                    // 6 legs (3 pairs)
              for (const k of [0.4, 0.0, -0.4])
                line(ctx, bx + c * k * rPx * 0.5 - s * off * rPx * 0.75, by + s * k * rPx * 0.5 + c * off * rPx * 0.75,
                  bx + c * k * rPx * 0.5 - s * off * rPx * 1.35, by + s * k * rPx * 0.5 + c * off * rPx * 1.35,
                  Math.max(0.8, 1.5 * S), edgeC, 0.85);
            for (const off of [-1, 1])                    // 2 antennae
              line(ctx, bx + c * rPx * 1.0, by + s * rPx * 1.0,
                bx + c * rPx * 1.5 - s * off * rPx * 0.55, by + s * rPx * 1.5 + c * off * rPx * 0.55,
                Math.max(0.6, 1.0 * S), edgeC, 0.8);
            corePx(ctx, bx + c * rPx * 0.7, by + s * rPx * 0.7, rPx * 0.18, mixHex(bodyC, '#000000', 0.55)); // the eye (dark)
          }
        } else if (pshp.segShape === 'sigma') {          // THE SIGMA — a gold chalk Σ, rotated to face
          // b44 FE fold #4: bigger (×1.25) and a true CHALK stroke — a wide
          // gold under-line (the outline) with a bright white-chalk core on
          // top. v1 was a single thin gold line: it read as a "gold
          // scribble", not a chalked symbol.
          const a = p.facing, c = Math.cos(a), s = Math.sin(a);
          const P = (lx, ly) => [bx + lx * c - ly * s, by + lx * s + ly * c];
          const chalkEdge = mixHex(bodyC, '#000000', 0.35);
          const k = 1.25 * rPx;
          for (const [x0, y0, x1, y1] of [[-0.9, -0.9, 0.9, -0.9], [0.9, -0.9, -0.9, 0], [-0.9, 0, 0.9, 0.9], [-0.9, 0.9, 0.9, 0.9]]) {
            const [ax, ay] = P(x0 * k, y0 * k), [px2, py2] = P(x1 * k, y1 * k);
            line(ctx, ax, ay, px2, py2, Math.max(1.6, 4.2 * S), chalkEdge, 0.9);
            line(ctx, ax, ay, px2, py2, Math.max(1.0, 2.4 * S), '#f4fff4', 0.95);
          }
          if (i === 0) corePx(ctx, bx, by, rPx * 0.2, '#ffffff'); // b45: accent
        } else if (pshp.segShape === 'lizard') {         // THE LIZARD — a bold gold reptile: capsule body, THICK dark legs, a snout + eye, a whippy tail, a dark dorsal ridge
          // b49 pass 2 (still read "a gold seed" — gold-on-gold sand): the dark
          // accents are what break the silhouette. Darker edge (0.52), THICKER
          // legs, a bolder ridge, a bigger dark eye.
          const a = p.facing, c = Math.cos(a), s = Math.sin(a);
          const edgeC2 = mixHex(bodyC, '#000000', 0.52);
          for (const off of [-1, 1])
            for (const k of [0.5, -0.5]) {
              const legPh = Math.sin(t * 6 + i + (off > 0 ? 0 : Math.PI)) * 0.2;
              line(ctx, bx + c * k * rPx - s * off * rPx * 0.55, by + s * k * rPx + c * off * rPx * 0.55,
                bx + c * (k + legPh) * rPx - s * off * rPx * 1.25, by + s * (k + legPh) * rPx + c * off * rPx * 1.25,
                Math.max(1.3, 2.4 * S), edgeC2, 0.95);
            }
          const sway = Math.sin(t * 8 + i) * rPx * 0.3;
          const tail = triPts([bx - c * rPx * 0.9, by - s * rPx * 0.9],
            [bx - c * rPx * 2.5 - s * (rPx * 0.62 + sway), by - s * rPx * 2.5 + c * (rPx * 0.62 + sway)],
            [bx - c * rPx * 2.5 + s * (rPx * 0.62 + sway), by - s * rPx * 2.5 - c * (rPx * 0.62 + sway)]);
          fillPoly(ctx, tail, bodyC, 0.9); strokePoly(ctx, tail, Math.max(0.8, 1.3 * S), edgeC2, 0.9);
          const body = roundedRectPts(bx, by, rPx * 2.4, rPx * 1.35, rPx * 0.62, a);
          fillPoly(ctx, body, bodyC); strokePoly(ctx, body, Math.max(0.9, 1.4 * S), edgeC2, 0.95);
          line(ctx, bx - c * rPx * 0.9, by - s * rPx * 0.9, bx + c * rPx * 0.6, by + s * rPx * 0.6, Math.max(1.1, 2.1 * S), edgeC2, 0.8); // the dorsal ridge
          if (i === 0) {
            const head = discPts(bx + c * rPx * 1.15, by + s * rPx * 1.15, rPx * 0.75);
            fillPoly(ctx, head, bodyC); strokePoly(ctx, head, Math.max(0.8, 1.3 * S), edgeC2, 0.95);
            const snout = triPts([bx + c * rPx * 1.95, by + s * rPx * 1.95],
              [bx + c * rPx * 1.15 - s * rPx * 0.45, by + s * rPx * 1.15 + c * rPx * 0.45],
              [bx + c * rPx * 1.15 + s * rPx * 0.45, by + s * rPx * 1.15 - c * rPx * 0.45]);
            fillPoly(ctx, snout, bodyC, 0.95); strokePoly(ctx, snout, Math.max(0.8, 1.2 * S), edgeC2, 0.9);
            corePx(ctx, bx + c * rPx * 1.35, by + s * rPx * 1.35, rPx * 0.2, mixHex(bodyC, '#000000', 0.65)); // the eye (dark)
          } else corePx(ctx, bx - rPx * 0.3, by - rPx * 0.3, rPx * 0.2, segC, 0.85);
        } else if (pshp.segShape === 'ciliate') {        // THE CILLIATE — an oval body, a fringe of wiggling cilia, a dark nucleus
          const a = p.facing, c = Math.cos(a), s = Math.sin(a);
          const body = roundedRectPts(bx, by, rPx * 2.3, rPx * 1.5, rPx * 0.75, a);
          for (let k = 0; k < 12; k++) {
            const ca = (k / 12) * TAU;
            const wig = Math.sin(t * 8 + k * 1.3) * 0.3;
            const ox = c * Math.cos(ca) - s * Math.sin(ca), oy = s * Math.cos(ca) + c * Math.sin(ca);
            line(ctx, bx + ox * rPx * 1.05, by + oy * rPx * 0.72,
              bx + ox * rPx * (1.4 + wig), by + oy * rPx * (1.05 + wig),
              Math.max(0.5, 0.9 * S), mixHex(bodyC, '#ffffff', 0.35), 0.75);
          }
          fillPoly(ctx, body, bodyC); strokePoly(ctx, body, Math.max(0.75, 1.2 * S), mixHex(bodyC, '#000000', 0.4), 0.9);
          if (i === 0) {
            fillPoly(ctx, roundedRectPts(bx - c * rPx * 0.35, by - s * rPx * 0.35, rPx * 0.9, rPx * 0.5, rPx * 0.25, a), mixHex(bodyC, '#000000', 0.45), 0.85);
            corePx(ctx, bx + c * rPx * 0.8, by + s * rPx * 0.8, rPx * 0.2, '#ffffff'); // b45: accent
          } else corePx(ctx, bx - rPx * 0.3, by - rPx * 0.3, rPx * 0.2, segC, 0.85);
        } else if (pshp.segShape === 'moon') {           // THE MOON — a cratered gold-cream disc
          // b44 rep pass (Art Critic): at phone scale the 0.14-0.28 craters
          // vanished — the player read as a plain glowing dot. Roundness +
          // BIG craters is what separates a moon from the angular asteroids
          // around it: craters up ~1.8×, and the disc a touch larger.
          const body = discPts(bx, by, rPx * 1.35);
          fillPoly(ctx, body, bodyC); strokePoly(ctx, body, Math.max(0.75, 1.2 * S), mixHex(bodyC, '#000000', 0.35), 0.9);
          for (const [ox, oy, rr] of [[-0.5, -0.4, 0.5], [0.45, 0.15, 0.38], [0.1, -0.75, 0.3]])
            corePx(ctx, bx + ox * rPx, by + oy * rPx, rPx * rr, mixHex(bodyC, '#000000', 0.45), 0.85);
          if (i === 0) corePx(ctx, bx, by, rPx * 0.2, '#ffffff'); // b45: accent
        } else if (pshp.segShape === 'wisp') {            // THE WISP — a bold wind vortex: thick tapering arcs + a bright gold head + a flickering spark
          // b49 pass 2 (a pale washed smudge lost in the rain): bigger, more opaque
          // gold, and a flickering white-gold spark at the leading edge so it holds
          // against the pale drops.
          ctx.save(); ctx.translate(bx, by); ctx.rotate(p.facing + Math.sin(t * 3 + i) * 0.15);
          for (const [rad, w, al] of [[1.1, 4.0, 1.0], [1.5, 3.0, 0.8], [1.9, 2.2, 0.6]]) {
            ctx.strokeStyle = withAlpha(bodyC, al);
            ctx.lineWidth = Math.max(1.2, w * S);
            ctx.beginPath(); ctx.arc(0, 0, rPx * rad, Math.PI * 0.6, Math.PI * 1.4); ctx.stroke();
          }
          const hd = discPts(rPx * 0.4, 0, rPx * 1.05);
          fillPoly(ctx, hd, bodyC);
          strokePoly(ctx, hd, Math.max(0.75, 1.1 * S), mixHex(bodyC, '#000000', 0.3), 0.9);
          if (i === 0) { // a flickering spark at the leading edge
            const sp = 0.5 + 0.5 * Math.sin(t * 12);
            ctx.strokeStyle = withAlpha('#fff6d0', 0.5 + 0.5 * sp);
            ctx.lineWidth = Math.max(1.0, 1.8 * S);
            ctx.beginPath();
            ctx.moveTo(rPx * 0.7, -rPx * 0.5);
            ctx.lineTo(rPx * 1.15, -rPx * 0.05);
            ctx.lineTo(rPx * 0.9, rPx * 0.15);
            ctx.lineTo(rPx * 1.35, rPx * 0.55);
            ctx.stroke();
          }
          ctx.restore();
          if (i === 0) corePx(ctx, bx + fx * rPx * 0.55, by + fy * rPx * 0.55, rPx * 0.3, '#ffffff');
        } else if (pshp.segShape === 'firefly') {         // THE FIREFLY — a dark beetle: capsule body, translucent oval wings, a gold tail lantern
          const a = p.facing, c = Math.cos(a), s = Math.sin(a);
          for (const off of [-1, 1]) {
            // R54 PLAYER CALL (device): "the wings should be a semi transparent
            // oval with a faint white outline, should look like a firefly."
            // Replaces the old flickering line-stubs: a real oval wing,
            // translucent white fill + faint white outline, flapping on the
            // same beat (scale-y). Drawn UNDER the body (this comes first).
            const flap = 0.7 + 0.3 * Math.abs(Math.sin(t * 14 + i * 1.3));
            ctx.save();
            ctx.translate(bx - s * off * rPx * 0.95 - c * rPx * 0.1, by + c * off * rPx * 0.95 - s * rPx * 0.1);
            ctx.rotate(a);
            ctx.scale(1, flap);
            ctx.fillStyle = 'rgba(255,255,255,0.13)';
            ctx.strokeStyle = 'rgba(255,255,255,0.40)';
            ctx.lineWidth = Math.max(0.6, 0.9 * S);
            ctx.beginPath();
            ctx.ellipse(0, 0, rPx * 1.3, rPx * 0.62, 0, 0, TAU);
            ctx.fill(); ctx.stroke();
            ctx.restore();
          }
          // R56 device pass (player): "we want the light to affect the body,
          // not just silhouette" — the lantern spills warm light across the
          // beetle: strongest on the tail segment (the lantern's own, on its
          // own breath phase), fading toward the head. The dark edge stroke
          // stays, so the silhouette is still a solid beetle — a body LIT by
          // its own light, not a ball of light (the b45 constraint holds
          // where it mattered).
          const lpL = 0.6 + 0.4 * Math.sin(t * 5 + 1); // same phase as the pool + halo
          const litW = i === 2 ? (0.30 + 0.22 * lpL) : i === 1 ? 0.16 : 0.08;
          const bodyLit = mixHex(bodyC, '#ffb340', litW);
          const body = roundedRectPts(bx, by, rPx * 1.9, rPx * 1.15, rPx * 0.55, a); // b49: bigger; the body colour is lifted in the skin so it no longer vanishes on the bog
          fillPoly(ctx, body, bodyLit); strokePoly(ctx, body, Math.max(0.75, 1.2 * S), mixHex(bodyC, '#000000', 0.4), 0.9);
          if (i === 0) { // head: a small cap + a white eye + elbowed antennae (b49: the beetle silhouette)
            const hd = discPts(bx + c * rPx * 0.9, by + s * rPx * 0.9, rPx * 0.55);
            fillPoly(ctx, hd, bodyLit); strokePoly(ctx, hd, Math.max(0.75, 1 * S), mixHex(bodyC, '#000000', 0.4), 0.9);
            for (const off of [-1, 1]) // two elbowed antennae
              line(ctx, bx + c * rPx * 1.2, by + s * rPx * 1.2,
                bx + c * rPx * 1.75 - s * off * rPx * 0.45, by + s * rPx * 1.75 + c * off * rPx * 0.45,
                Math.max(0.6, 1.0 * S), mixHex(bodyC, '#ffffff', 0.3), 0.8);
            corePx(ctx, bx + c * rPx * 1.1, by + s * rPx * 1.1, rPx * 0.16, '#ffffff');
          } else if (i === 2) { // the TAIL wears the lantern — the firefly's signature: a glow on a solid body
            // R46 FE gate: the lantern was a 0.38r dot — on the bog it had
            // to POP. Now an additive warm-gold halo + a bigger white-hot
            // core, pulsing on the same breath.
            const lp = 0.6 + 0.4 * Math.sin(t * 5 + 1 + ph); // b59.112: per-body phase (the echo's lantern is out of breath with the main's)
            const lx = bx - c * rPx * 0.8, ly = by - s * rPx * 0.8;
            const lr = rPx * (0.62 + 0.14 * lp); // b49: the lantern pops to anchor the lifted beetle
            // R54 device pass: the 3.0×r / 0.9-alpha halo blew the beetle out
            // into "a glowing orange ball" (the player couldn't see what the
            // character was). The LIGHT now lives in the ground pool above —
            // the lantern is a contained lamp: tight halo, bright but small.
            // b59.112 (device: "two spotlights flicker is too bright"): the
            // halo dims too — 0.42+0.2·lp → 0.30+0.14·lp.
            const lg = ctx.createRadialGradient(lx, ly, 0, lx, ly, lr * 2.1);
            lg.addColorStop(0, `rgba(255, 214, 80, ${0.30 + 0.14 * lp})`);
            lg.addColorStop(0.45, 'rgba(255, 186, 50, 0.16)');
            lg.addColorStop(1, 'rgba(255, 160, 30, 0)');
            ctx.save(); ctx.globalCompositeOperation = 'lighter';
            ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(lx, ly, lr * 2.1, 0, TAU); ctx.fill();
            ctx.restore();
            corePx(ctx, lx, ly, lr * 0.85, '#ffdf70', 1);
            corePx(ctx, lx, ly, lr * 0.42, '#fff8e0', 1);
          } else corePx(ctx, bx - c * rPx * 0.4, by - s * rPx * 0.4, rPx * 0.16, segC, 0.8);
        } else if (pshp.segShape === 'shard') {           // THE SHARD — an elongated gold crystal, pointy leading face + bright facet
          const a = p.facing, c = Math.cos(a), s = Math.sin(a);
          const P = (lx, ly) => [bx + lx * c - ly * s, by + lx * s + ly * c];
          const k = rPx * (i === 0 ? 1.15 : 0.85);
          const pts = [[1.5, 0], [0.95, 0.6], [-0.35, 0.75], [-1.15, 0.4], [-1.15, -0.4], [-0.35, -0.75]].map(([lx, ly]) => P(lx * k, ly * k));
          fillPoly(ctx, pts, segC);
          strokePoly(ctx, pts, Math.max(0.75, 1.2 * S), mixHex(segC, '#000000', 0.35), 0.9);
          // the bright leading facet (the light runs the front face)
          const fac = [[1.5, 0], [0.95, 0.6], [0.3, 0.2], [0.55, -0.25]].map(([lx, ly]) => P(lx * k, ly * k));
          fillPoly(ctx, fac, mixHex(segC, '#ffffff', 0.45), 0.85);
          if (i === 0) { const [fx0, fy0] = P(0.5 * k, 0); corePx(ctx, fx0, fy0, rPx * 0.2, '#ffffff'); }
          else corePx(ctx, bx - c * rPx * 0.3, by - s * rPx * 0.3, rPx * 0.16, segC, 0.8);
        } else if (pshp.segShape === 'inkworm') {         // THE INKWORM — ink-dark drops, your gold core inside
          // inkwell v2 (R46): the campaign's only dark player — a drop of
          // ink per segment, the warm gold core carried in it (the bloom
          // pipeline re-points the halos at the gold, so the light stays
          // yours while the silhouette is ink).
          // R46 AC fold: at roster scale the 0.42r core + 0.15r glint read
          // as "two white eye dots" and the gold was invisible — the
          // "carrying light" half of the referent died. The head core is
          // now BIG (0.58r) and the glint a small off-centre highlight, so
          // the gold reads as THE light at every scale.
          const body = discPts(bx, by, rPx * 1.15);
          fillPoly(ctx, body, bodyC); strokePoly(ctx, body, Math.max(0.75, 1.1 * S), mixHex(bodyC, '#000000', 0.3), 0.9);
          corePx(ctx, bx, by, rPx * (i === 0 ? 0.58 : 0.3), coreC, 0.95); // the gold core — the light in the ink
          if (i === 0) corePx(ctx, bx - rPx * 0.22, by - rPx * 0.22, rPx * 0.12, '#fffef4', 0.85); // a page glint, not an eye
        } else if (pshp.segShape === 'gearbot') {         // THE GEARBOT — a small gold gear: teeth on a ring, a hub, a blinking eye
          const R = rPx * 1.05;
          ctx.save(); ctx.translate(bx, by); ctx.rotate(p.facing + t * 1.2);
          for (let k2 = 0; k2 < 10; k2++) { // tooth stubs
            const a2 = (k2 / 10) * TAU;
            line(ctx, Math.cos(a2) * R * 0.85, Math.sin(a2) * R * 0.85,
              Math.cos(a2) * R * 1.32, Math.sin(a2) * R * 1.32,
              Math.max(1, R * 0.42), mixHex(bodyC, '#000000', 0.2), 0.95);
          }
          fillPoly(ctx, discPts(0, 0, R), bodyC);
          strokePoly(ctx, discPts(0, 0, R), Math.max(0.75, 1.2 * S), mixHex(bodyC, '#000000', 0.4), 0.9);
          fillPoly(ctx, discPts(0, 0, R * 0.45), mixHex(bodyC, '#000000', 0.35), 0.9); // the hub
          ctx.restore();
          const blink = 0.5 + 0.5 * Math.sin(t * 2.2 + i * 1.7); // the eye blinks
          corePx(ctx, bx + fx * rPx * 0.75, by + fy * rPx * 0.75, rPx * 0.24,
            i === 0 ? segC : mixHex(segC, '#000000', 0.3), 0.5 + 0.5 * blink);
        } else if (pshp.segShape === 'angler') {          // THE ANGLER — a deep-sea drifter; the light is the LURE on a stalk
          const a = p.facing, c = Math.cos(a), s = Math.sin(a);
          const edgeC = mixHex(bodyC, '#000000', 0.38);
          if (i === 0) {
            // b49 pass 2 (faint at scale): the full creature lives on the head only —
            // a bolder body, a bigger tail fin, and the lure; the trail is a simple rear.
            const tx = bx - c * rPx * 1.0, ty = by - s * rPx * 1.0;
            const fin = triPts([tx, ty],
              [tx - c * rPx * 0.6 - s * rPx * 0.6, ty - s * rPx * 0.6 + c * rPx * 0.6],
              [tx - c * rPx * 0.6 + s * rPx * 0.6, ty - s * rPx * 0.6 - c * rPx * 0.6]);
            fillPoly(ctx, fin, bodyC, 0.9); strokePoly(ctx, fin, Math.max(0.8, 1.2 * S), edgeC, 0.9);
            const body = roundedRectPts(bx, by, rPx * 2.1, rPx * 1.45, rPx * 0.65, a);
            fillPoly(ctx, body, bodyC); strokePoly(ctx, body, Math.max(0.8, 1.3 * S), edgeC, 0.95);
            corePx(ctx, bx + c * rPx * 0.65, by + s * rPx * 0.65, rPx * 0.22, '#ffffff'); // the eye
            // the lure — a stalk arcing up-forward from the head, ending in
            // the light. b59.52 (player, device: "the body pieces don't
            // rotate around the same anchor point"): the stalk's up-offset
            // was SCREEN-space, so as the head turned the lure orbited a
            // DIFFERENT centre (and stretched). It now lives in the body's
            // own frame (PU below, identical at facing-right): every piece
            // pivots on the head, like the fin and the body.
            const PU = (u, v) => [bx + c * u - s * v, by + s * u + c * v];
            const [l0x, l0y] = PU(rPx * 0.2, -rPx * 0.6);
            const [l1x, l1y] = PU(rPx * 0.85, -rPx * 1.4);
            const [l2x, l2y] = PU(rPx * 1.2, -rPx * 1.05);
            ctx.strokeStyle = mixHex(bodyC, '#ffffff', 0.3);
            ctx.lineWidth = Math.max(1.0, 1.6 * S);
            ctx.beginPath();
            ctx.moveTo(l0x, l0y);
            ctx.quadraticCurveTo(l1x, l1y, l2x, l2y);
            ctx.stroke();
            const lp = 0.6 + 0.4 * Math.sin(t * 5 + 1);
            const lx = l2x, ly = l2y;
            const lr = rPx * (0.45 + 0.12 * lp);
            const lg = ctx.createRadialGradient(lx, ly, 0, lx, ly, lr * 2.8);
            lg.addColorStop(0, 'rgba(255, 246, 208, 0.95)');
            lg.addColorStop(0.4, 'rgba(255, 214, 80, 0.5)');
            lg.addColorStop(1, 'rgba(255, 200, 60, 0)');
            ctx.save(); ctx.globalCompositeOperation = 'lighter';
            ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(lx, ly, lr * 2.8, 0, TAU); ctx.fill();
            ctx.restore();
            corePx(ctx, lx, ly, lr, '#fff3c0', 1);
            corePx(ctx, lx, ly, lr * 0.5, '#ffffff', 1);
          } else {
            // trail: a simple tapering body (the creature's rear), no fin/lure
            const tb = roundedRectPts(bx, by, rPx * 1.5, rPx * 1.0, rPx * 0.5, a);
            fillPoly(ctx, tb, bodyC); strokePoly(ctx, tb, Math.max(0.75, 1.1 * S), edgeC, 0.85);
            corePx(ctx, bx - c * rPx * 0.3, by - s * rPx * 0.3, rPx * 0.16, segC, 0.8);
          }
        } else if (pshp.segShape === 'spark') {           // THE SPARK — a molten coal: an angular chunk, a white-hot heart, molten cracks
          const a = p.facing, c = Math.cos(a), s = Math.sin(a);
          const P = (lx, ly) => [bx + lx * c - ly * s, by + lx * s + ly * c];
          const rock = [[1.15, 0.1], [0.7, 0.85], [-0.55, 0.95], [-1.15, 0.35], [-1.0, -0.6], [0.35, -0.95]].map(([lx, ly]) => P(lx * rPx, ly * rPx));
          fillPoly(ctx, rock, bodyC); strokePoly(ctx, rock, Math.max(0.75, 1.3 * S), mixHex(bodyC, '#000000', 0.35), 0.9);
          for (const [x0, y0, x1, y1] of [[0, 0, 0.9, -0.7], [0, 0, -0.8, 0.75], [0, 0, 0.3, 0.95]]) {
            const [ax, ay] = P(x0 * rPx, y0 * rPx), [px2, py2] = P(x1 * rPx, y1 * rPx);
            line(ctx, ax, ay, px2, py2, Math.max(0.8, 1.4 * S), mixHex(bodyC, '#ffffff', 0.55), 0.85);
          }
          const pulse = 0.85 + 0.15 * Math.sin(t * 6 + i);
          corePx(ctx, bx, by, rPx * 0.5 * pulse, '#fff3c0', 0.98);
          corePx(ctx, bx, by, rPx * 0.26 * pulse, '#ffffff', 1);
          if (i === 2) corePx(ctx, bx - c * rPx * 1.5, by - s * rPx * 1.5, rPx * 0.18, '#ffd166', 0.8); // a trailing ember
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
          if (i === 0) corePx(ctx, bx, by, rPx * 0.22, '#ffffff'); // b45: accent
        }
      }
      else this.core(bx, by, r * 0.9, i === 0 ? coreC : bodyC);
      ctx.globalAlpha = 1;
      if (this.shadowOk) ctx.shadowBlur = 0; // the silhouette bloom is per-segment
    }
    // b57 Ward: the shield is UP — a cool rim ring around the body. Cool
    // cyan, off the warm player channel and the red hazard channel: it reads
    // as "protected" at a glance, and it vanishes the moment it's spent.
    // b59.94 (player: "the blue circle for the player shield should be
    // bigger"): the offset doubles 7 → 14 — the ring now sits clearly
    // AROUND the body instead of hugging it, and the line keeps its weight
    // at the new radius.
    if (p.stats.ward && p.wardUp) {
      // b59.124 (player, device: "shield is still too tight around the
      // player especially on larger player themes"): the ring offset was
      // a FIXED +14px — at the base body that's a 2.0× gap, but on a
      // big-theme body (pr ×3) the same 14px is a 1.47× gap and the ring
      // sits ON the body. Now the offset is PROPORTIONAL (2.1× pr — the
      // base gap is ~unchanged, and every theme keeps its own margin).
      // Draw-only: the ward absorbs damage, it has no hitbox.
      const wr = pr * 2.1;
      ctx.strokeStyle = withAlpha('#8fd8ff', 0.75);
      ctx.lineWidth = Math.max(1.5, 3 * S);
      ctx.beginPath(); ctx.arc(x, y, wr * S, 0, TAU); ctx.stroke();
      ctx.fillStyle = withAlpha('#8fd8ff', 0.07);
      ctx.beginPath(); ctx.arc(x, y, wr * S, 0, TAU); ctx.fill();
    }
    // b45 bloom fold: the heart point-light shrinks to an inner accent —
    // the silhouette bloom above carries the body's glow now.
    this.glow(x, y, pr * (objSeg ? 0.9 : 1.25) * beacon * gl, heartC, bodyA * (objSeg ? 0.4 : 0.6) * ga);
    ctx.globalAlpha = bodyA;
    this.core(x + fx * pr * 0.4 * S, y + fy * pr * 0.4 * S, pr * 0.38, headC);
    ctx.globalAlpha = 1;

    // (b57 device call: the circular HP ring around the worm is gone — the
    // player found it distracting. HP lives in the top bar now; below 10%
    // the screen edges take over, in the Warden-warning language.)
  }

  drawEnemy(e, x, y, sx, sy) {
    const ctx = this.ctx;
    const S = this.ss;
    // Skinned world palette (R39): the swarm's identity. Hazard cues stay
    // universal — the Warden's telegraph/charge/shockwave lines keep their
    // red safety language (QA legibility floors); only the body art wears
    // the skin.
    const skE = this.skin.enemy || {};
    const skW = e.kind === 'warden' ? (this.skin.warden || {}) : null;
    // shape (R41): the world's shape language — parameter tables consumed
    // with ?? fallbacks; neon shape {} → every default (shipped geometry).
    const shape = this.skin.shape || {};
    // b59.28 (player directive): the world is drawn at the player's GLOBAL
    // draw scale. The R59.21 perceived floors are RELATIVE (smallest enemy
    // ≥ 0.5× the player, Warden ≥ 1.5×) and were tuned with the player at
    // drawScale 1.0. The global player drawScale (CFG.player.drawScale —
    // the b57 screen-dependent head floor, retired) draws the player 1.5×
    // on EVERY screen, so every enemy body and the Warden follow the same
    // factor: the tuned ratios — and the floors — hold at any screen scale
    // (a per-kind `scale` below stays a tuning hook, 1 = none). DRAW-only:
    // the hitbox (e.radius) and all collision stay untouched (the R59.21 /
    // b57 draw-only precedent).
    const r = e.radius * ((shape[e.kind] || {}).scale || 1) * (CFG.player.drawScale || 1);

    // Warden telegraph: lerp red -> white-hot, spikes extend
    let color = skE[e.kind] || e.color;
    let tele = 0;
    let ph = 1; // overall alpha for the Warden body (1 = solid)
    if (e.kind === 'warden') {
      tele = e.state === 'telegraph' ? 1 : e.state === 'strike' ? 1 : e.state === 'charge' ? 0.5 : 0; // b59.112: the strike body runs the same windup heat as the lunge
      // b59.116: THE ENRAGE — the moment the 80s mark passes the body goes
      // WHITE-HOT (the phase-heat language: the star "goes white-hot as the
      // fight heats"). Both draw paths read `color`, so the object Wardens
      // (peppermint, pulsar, core, great white…) shift with the glow ones.
      // The voice (audio) embellishes; this is the cue.
      if (e.enraged) color = mixHex(color, '#ffffff', 0.55);
      // b59.38 (abyss): THE CLOAK — the Deep One VANISHES: the body fades
      // out, then it reappears elsewhere. b59.89 (player: "while the light
      // is moving, the Warden should disappear completely"): the old 12%
      // ghost floor is gone — the body is fully GONE within the first half
      // of the vanish; for the rest, the burrowing light alone moves.
      if (e.state === 'cloak') {
        const cl0 = CFG.warden.acts.cloak;
        const cv = cl0.vanish + (cl0.holdFreeze || 0); // b59.176: the TOTAL clock (chase + frozen read)
        const cvt = 1 - Math.max(0, e.stateT) / cv; // 0 at start → 1 at end
        ph = cvt < 0.5 ? 0.5 * (1 - cvt * 2) : 0;
      }
    }
    // b59.28 (FE act): the deep's motes CONDENSE — while e.fadeT lives the
    // body fades in out of the dark (15% at spawn → solid at 0). The
    // shimmer ring (case 'mote') is the tell: the ambush is a promise.
    // the fade window is the CONFIG's (QA nit: the old hardcoded 0.6 would
    // drift from CFG and drive fadeK negative on a stale/long fadeT)
    const fadeK = e.fadeT > 0
      ? Math.min(1, Math.max(0.15, 0.15 + 0.85 * (1 - e.fadeT / (CFG.warden.acts.darkspawn.fade || 0.6))))
      : 1;
    if (tele > 0) color = mixHex(e.color, '#ffd7d7', tele * 0.8);
    // R59.19 (FE ruling): the PHASE HEAT — as the fight climbs phases the
    // Warden's hazard colour runs hotter toward white-hot, so "how hot" the
    // fight is reads at a glance and the shift breath reads as an inhale
    // before the colour spike (FE: "the phase-3 desperate tier visible as
    // a state, not just a stat"). Phase 0-1 keep their own colour (the read
    // is unchanged), phase 2 runs hot, phase 3 is white-hot. It rides the
    // hazard `color`, so only the Warden's red code heats — the skin's body
    // art (skW-derived) keeps its identity: the ghost eel stays pale, the
    // thunderbird's slate wings stay slate, their RED parts burn.
    const heat = e.kind === 'warden' && e.phase >= 2 ? (e.phase >= 3 ? 0.8 : 0.32) : 0; // 0.8: FE re-check — 0.65 read as "pink bird", the desperate tier must be the hottest thing in the run
    if (heat > 0) color = mixHex(color, '#ffffff', heat);
    // b59.117 (device): THE PHASE PULSE — the shift's moment. The screen
    // flash + glitch voice read as player damage, so the cue moved onto the
    // body: a 0.6s white-hot flare as the Warden inhales its new phase.
    // Local to the body (works on every background), off the hazard
    // channel (never collides with the red attack tells), and it stacks
    // with the standing phase-heat steps above — the shift is a visible
    // INHALE into a hotter colour that then holds.
    if (e.kind === 'warden' && e.phasePulse > 0) color = mixHex(color, '#ffffff', 0.45 * e.phasePulse);
    // b59.28 (FE act): the overclocked Core runs WHITE-HOT while the frenzy
    // lives — and in the still windup that arms it (the body is the tempo's
    // tell, not just the clock). The burnout vents the opposite: a dimmed,
    // tired body you can land free shots on. AC (convergence): at 0.5 the
    // red base read "soft pink chip", and at 0.85 the re-shot still kept a
    // visible pink tint — push to 0.95: the WHOLE body goes white while it
    // runs hot (the constant dark under-plate + pin edge keep the CPU's
    // silhouette; the red identity returns on cooldown, so the heat state
    // is the contrast, not a tint).
    if (e.kind === 'warden' && (e.frenzyT > 0 || e.state === 'ocWindup')) color = mixHex(color, '#ffffff', 0.95);
    if (e.kind === 'warden' && e.state === 'ocCooldown') color = mixHex(color, '#8a93a6', 0.35);

    // B42: solid-object worlds — the object IS the read (no halo). Swarm
    // mobs are fully owned by the object branch; the Warden only swaps its
    // body art (the hazard code is universal; the archetype aura rings were
    // cut in b59.87).
    if (this.skin.material === 'object' && e.kind !== 'warden') {
      // R42 fold (QA F3): the early return used to skip the hit-flash and
      // HP bar. Solid hit reaction instead of a glow blob: a scale pop on
      // the object while hitFlash is live, plus the desktop HP bar.
      const pop = 1 + (e.hitFlash > 0 ? 0.15 * e.hitFlash : 0);
      this.drawObjectSwarm(e, x, y, S, color, r * S * pop);
      if (e.stunT > 0) this.drawStunSparks(e, x, y, S, r); // b59.162: the stun read survives the early return (the QA F3 pattern)
      this.drawHpBar(e, x, y, S, color, r * S);
      return;
    }

    // R42 fold (player: "the warden looks like a blob of light"): the
    // object-world MOBS stay halo-free — solid objects, not glow blobs.
    // b59.121 (player: "with the new change all wardens should have the
    // red halo as it's the phase indicator"): the WARDEN carries the halo
    // in EVERY world now — since b59.118 it IS the phase indicator
    // (whisper at phase 0 → full at phase 3), and a phase read missing
    // from half the campaign is a broken one. In object worlds it is
    // drawn NON-additive (add=false): inkwell is the campaign's only
    // bright floor, where additive light clamps into the cream paper and
    // the red would vanish — source-over reads the same red on paper and
    // on dark floors alike. The solid body art still leads; the halo
    // sits behind it as the danger/phase ring. Glow worlds are
    // byte-identical to before (additive).
    if (e.kind === 'warden' || this.skin.material !== 'object') {
      // R56 device fold (user: "ember/frost/abyss enemies all look the same —
      // that glowy-blob look"): the universal 3.1× halo was so large it
      // swallowed the silhouette, so the three glow worlds read as the SAME
      // glow in three colours (the R42 failure, now on the enemy channel).
      // A per-skin `enemyGlow` (default 1.0) tightens the non-Warden bloom so
      // the world's FORM reads — ember angular, frost crystalline, abyss
      // smooth/tendril. The Warden keeps 3.4×: it must stay the loudest thing.
      // b59.118 (device: "all the wardens have a huge red glow now? even
      // from the first depth" — the halo has run since the FIRST commit as
      // the "loudest thing" hierarchy, but with the phase-shift screen
      // flash gone (b59.117) and the b59.116 fights longer, the STATIC
      // full-volume halo now reads as permanent red furniture): the halo
      // now LOUDERS with the fight — the current full 3.4×/0.95 is
      // phase 3 only, ramping per phase; phase 0 is a whisper (the
      // telegraph + red tells still carry the frame-1 read — the halo was
      // never the cue, the volume is the escalation).
      const eg = this.skin.enemyGlow ?? 1;
      const haloK = e.kind === 'warden' ? [0.15, 0.45, 0.75, 1][e.phase || 0] ?? 1 : 1;
      // b59.130 (player, device: "the red glow that's supposed to show
      // warden phase looks more white than red at low phase levels"):
      // the phase ring keeps the Warden's hazard RED. It used to ride the
      // body's `color` — the light skins (the pantry's steel spoon) made
      // it glow WHITE, and at phase 2+ the white phase-heat washed every
      // world's ring toward pink. The ring is the phase indicator
      // (b59.121): red at every phase, in every world; the body's own
      // heat-tint stays its separate read.
      const haloC = e.kind === 'warden' ? e.color : color;
      this.glow(x, y, r * (e.kind === 'warden' ? 3.4 : 3.1 * eg), haloC, 0.95 * haloK * ph * fadeK, this.skin.material !== 'object');
    }

    switch (e.kind) {
      case 'mote': {
        const shp = shape.mote || {};
        const pulse = 1 + (shp.pulse ?? 0.1) * Math.sin(e.t * (shp.pulseSpeed ?? 5));
        // b59.28 (FE act): the condensing body — the solid parts inherit the
        // fade (the halo above already wears it; the small tail glows are
        // too faint to matter at 15%).
        ctx.globalAlpha = fadeK;
        if (shp.tube) { // R58.9 AC (neon): a BENT TUBE — the world's own
          // material. The row was dots + a triangle: zero referents in a
          // world made of tubes. The hot white TIPS carry the "alive" cue.
          const a2 = e.angle + Math.sin(e.t * 1.7) * 0.25, c2 = Math.cos(a2), s2 = Math.sin(a2);
          const q = (lx, ly) => [x + (lx * c2 - ly * s2) * r * S, y + (lx * s2 + ly * c2) * r * S];
          const p0 = q(-1.15, 0), p1 = q(0.1, 0), p2 = q(0.45, -1.05);
          ctx.strokeStyle = withAlpha(color, 0.95); ctx.lineCap = 'round';
          ctx.lineWidth = Math.max(1.5, 3.4 * S * pulse);
          ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.stroke();
          this.core(p0[0], p0[1], r * 0.3 * pulse, '#ffffff');
          this.core(p2[0], p2[1], r * 0.3 * pulse, '#ffffff');
        } else {
          if (shp.spikes) this.star(x, y, shp.spikes, r * 0.7 * pulse * (1 + shp.spikeLen), r * 0.5 * pulse, e.angle, color, 0.95);
          else this.core(x, y, r * (shp.bodyR ?? 0.7) * pulse, color); // R59.21: bodyR knob (abyss 1.0 — the deep's soft bodies fatten)
          if (shp.nucleus) { // b59.28 (AC): the abyss mote's VOID centre — dark on the pale body
            this.core(x, y, r * 0.42 * pulse, mixHex(color, '#000000', 0.8));
          }
          if (!shp.noCore && !shp.nucleus) this.core(x, y, r * 0.4, '#ffffff'); // the white anchor dot: universal enemy cue
        }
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
          this.glow(tx, ty, 4, color, Math.max(0, 0.4 - i * 0.12) * fadeK);
        }
        // b59.28 (FE act): the condensation SHIMMER — a faint ring the size
        // of the body about to arrive (visible from frame one: the deep's
        // ambush is a promise, not a trap).
        if (e.fadeT > 0) {
          ctx.strokeStyle = withAlpha(color, 0.3 + 0.4 * fadeK);
          ctx.lineWidth = Math.max(1, 1.5 * S);
          ctx.beginPath(); ctx.arc(x, y, r * 1.25 * S, 0, TAU); ctx.stroke();
        }
        // b59.38 (microbe): THE CARRIER — a marked cell SWELLS: the body
        // bloats toward a red tint and a pulsing ring says it will burst.
        // Shoot the marked cell and the move fizzles (the counter).
        if (e.infect > 0) {
          const ip = 0.5 + 0.5 * Math.sin(this.bgTime * 14);
          this.core(x, y, r * (0.95 + 0.3 * ip), mixHex(color, '#ff5252', 0.55));
          ctx.strokeStyle = withAlpha('#ff5252', (0.45 + 0.4 * ip) * fadeK);
          ctx.lineWidth = Math.max(1, 2 * S);
          ctx.beginPath(); ctx.arc(x, y, r * (1.5 + 0.4 * ip) * S, 0, TAU); ctx.stroke();
        }
        ctx.globalAlpha = 1;
        break;
      }
      case 'dart': {
        const shp = shape.dart || {};
        if (shp.zig) { // R58.9 AC (neon): ZIG-ZAG FILAMENT — a lightning
          // bolt on the trace; the dart's triangle had no referent in a
          // world of tubes. The leading tip carries the "alive" cue.
          const c = Math.cos(e.angle), s = Math.sin(e.angle);
          const q = (lx, ly) => [x + (lx * c - ly * s) * r * S, y + (lx * s + ly * c) * r * S];
          const z = [q(-1.5, 0), q(-0.6, -0.55), q(0.3, 0.45), q(1.4, 0)];
          ctx.strokeStyle = withAlpha(color, 0.95); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
          ctx.lineWidth = Math.max(1.2, 2.6 * S);
          ctx.beginPath(); ctx.moveTo(z[0][0], z[0][1]);
          for (let i = 1; i < 4; i++) ctx.lineTo(z[i][0], z[i][1]);
          ctx.stroke();
          this.core(z[3][0], z[3][1], r * 0.35, '#ffffff');
          break;
        }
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
        if (!shp.noCore) this.core(x, y, r * 0.7, '#ffffff'); // R58.9: neon's cracked ring drops the pupil (it read as a baby Warden)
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
        // b59.38 (garden): THE NEST — a real body that HATCHES: a woven
        // mound under the husk (the world's own leaf/wood) with a pulse
        // on each hatch beat. It is a regular enemy: shootable, breakable.
        if (e.nest) {
          const np = 0.5 + 0.5 * Math.sin(this.bgTime * 3);
          ctx.fillStyle = withAlpha('#3d5a2a', 0.55);
          ctx.beginPath(); ctx.ellipse(x, y + r * 0.55 * S, r * 1.5 * S, r * 0.85 * S, 0, 0, TAU); ctx.fill();
          ctx.strokeStyle = withAlpha('#9dff70', 0.4 + 0.3 * np);
          ctx.lineWidth = Math.max(1, 2 * S);
          ctx.beginPath(); ctx.arc(x, y, r * (1.3 + 0.25 * np) * S, 0, TAU); ctx.stroke();
        }
        break;
      }
      case 'spitter': {
        const shp = shape.spitter || {};
        // b59.23 (QA M1): clamped at 1.67 (the fireCd = 0 value) — the lunge
        // freezes fireCd ≤ 0 for its whole ~1.3 s run, so without the clamp
        // the overdriven glow (~8× body reach) persists through the pounce.
        const ready = Math.min(1.67, Math.max(0, 1 - (e.fireCd - 0.4) / 0.6));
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
        // b59.27 (FE act): THE FOUNDRY SLAMS — the LIFT is draw-only
        // (the well-swell precedent, QA N4): the hitbox stays put while
        // the body rises as its mass commits; sin(π·u) peaks mid-lift
        // and is back on the floor exactly at impact.
        if (e.state === 'stompLift') {
          const u = Math.min(1, Math.max(0, 1 - e.stateT / CFG.warden.acts.stomp.lift));
          y = y - Math.sin(Math.PI * u) * 30 * S;
        }
        // b44 rep pass: a Warden with its own `object` art routes to the
        // object path even in glow-material worlds (abyss/frost) — the
        // WARDEN switches, the enemies keep their designed glow language.
        if (this.skin.material === 'object' || (shape.warden && shape.warden.object)) {
          // R42: the object Warden (THE PEPPERMINT / THE PULSAR / THE
          // CORRUPT CORE, and R43's directional THE GREAT WHITE / HORNET /
          // GORGON / SPOON) — solid body art; the universal red hazard code
          // below (telegraph line, charge, shockwave) is untouched (the
          // archetype aura rings were cut in b59.87). ang = the facing
          // (toward the player).
          const wAng = Math.atan2(this.game.player.y - e.y, this.game.player.x - e.x);
          // b59.28 (FE act): the Peppermint SPINS UP while its spiral throws
          // (the disc is the swirl's clock, visible on the body).
          this.drawObjectWarden(x, y, S, r * S, color, skW, tele, ph, wAng, e.wellAmt || 0, e.state === 'candySpiral' ? 1 : 0, e.state === 'wellSwell'); // b59.115: the tell's frame-1 floor (render-side, sim pull unchanged)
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
          this.core(x, y, r * 0.28, '#ffffff'); // white-hot pupil
          if (wshp.molten) { // b59.28 (AC): EMBER'S WARDEN IS MOLTEN ROCK — the lunge lands
            // as a molten seam, so the BODY tells the act: three dark fissures
            // with a white-hot inner edge, rotating with the spike ring (they
            // are features of the body, not motion). A cracked rock at a
            // glance vs starlight's smooth limb-darkened disc — the cousins
            // are now strangers.
            const crk = mixHex(color, '#000000', 0.55);
            for (let i = 0; i < 3; i++) {
              const a = e.t * 0.5 + 0.9 + i * 2.09;
              const a2 = a + (i % 2 ? 0.45 : -0.4);
              const r0 = r * 0.3 * S, r1 = r * 0.7 * S, rm = (r0 + r1) / 2;
              ctx.strokeStyle = withAlpha(crk, 0.9);
              ctx.lineWidth = Math.max(2, 3 * S); // AC r2 polish: one hair thicker — the fissures must hold at speed, not shimmer off
              ctx.beginPath();
              ctx.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0);
              ctx.lineTo(x + Math.cos(a) * rm + Math.cos(a + 0.35) * r * 0.26 * S,
                         y + Math.sin(a) * rm + Math.sin(a + 0.35) * r * 0.26 * S);
              ctx.lineTo(x + Math.cos(a2) * r1, y + Math.sin(a2) * r1);
              ctx.stroke();
            }
          }
          ctx.globalAlpha = 1;
          this.glow(x, y, r * 1.2, (skW && skW.spore) || '#ff8a8a', 0.9 * ph); // its own spore color, not the player's cream
        }
        // b59.87 (player: "we don't need those rings"): the A2/A3 archetype
        // aura rings are CUT. The rings were a depth-tier tell (d4-6 / d7+),
        // but at phone scale they were another circle in a frame already full
        // of circles (AC pantry Q4: "the eye has to sort six kinds of disc"),
        // and the Warden's silhouette now stands on its own. e.arch still
        // drives the verb pool (entities.js) — only the drawn aura is gone.
        // b59.28 (FE act): THE GEODE RAISES THE FACET WARD — six facets ring
        // the gem in the world's own crystal light (the enemy channel: the
        // shield is the gem's light, not a hazard). Bright and intact while
        // the ward is young; the ring dims as aegisHp drains, and it is
        // GONE the moment the ward drops (the burst is the payoff).
        if (e.aegisT > 0) {
          const frac = Math.max(0, (e.aegisHp ?? 0) / (e.aegisMaxHp || 1));
          const fc = (this.skin.enemy || {}).mote || '#7fe0d0';
          const FR = r * 1.9 * S;
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(this.bgTime * 0.6);
          for (let i = 0; i < 6; i++) {
            const a0 = (i / 6) * TAU, a1 = ((i + 0.78) / 6) * TAU;
            ctx.beginPath();
            ctx.moveTo(Math.cos(a0) * FR * 0.82, Math.sin(a0) * FR * 0.82);
            ctx.lineTo(Math.cos(a0) * FR * 1.08, Math.sin(a0) * FR * 1.08);
            ctx.lineTo(Math.cos(a1) * FR * 1.08, Math.sin(a1) * FR * 1.08);
            ctx.lineTo(Math.cos(a1) * FR * 0.82, Math.sin(a1) * FR * 0.82);
            ctx.closePath();
            ctx.fillStyle = withAlpha(fc, 0.10 + 0.25 * frac);
            ctx.fill();
            ctx.strokeStyle = withAlpha(mixHex(fc, '#ffffff', 0.4), 0.25 + 0.55 * frac);
            ctx.lineWidth = Math.max(1, 2 * S);
            ctx.stroke();
          }
          ctx.restore();
        }
        // b59.28 (FE act): THE PULSAR SHEDS ITS STARS — the marks. A tell is
        // a shrinking red ring + a charging 4-point star (the strike's
        // marked-spot grammar: the universal red hazard code); the fall is a
        // warm streak from the sky (the star itself).
        if (e.meteors) {
          const mt = CFG.warden.acts.meteor;
          for (const m of e.meteors) {
            if (m.landed) continue;
            const mx = sx(m.x), my = sy(m.y);
            if (!m.falling) {
              const u = Math.min(1, Math.max(0, (e.meteorT - m.t0) / mt.tele)); // 0→1 over the tell
              // b59.114 (audit, QA): the ring converges onto the TRUE AoE
              // edge (mt.r — the impact bites r + body radius, the
              // sanctioned overshoot). The old 18px convergence undersold
              // the 84px bite 4.7× (mitigated by the visible falling star,
              // but a floor marker that converges to a point is a boundary
              // statement, not a direction line).
              const rr = (mt.r + 22 * (1 - u)) * S; // the ring shrinks onto the hazard edge
              ctx.strokeStyle = withAlpha('#ff5252', 0.35 + 0.45 * u);
              ctx.lineWidth = Math.max(1, 3 * S);
              ctx.beginPath(); ctx.arc(mx, my, rr, 0, TAU); ctx.stroke();
              const sp2 = (3 + 5 * u) * S; // the star charges as u → 1
              ctx.strokeStyle = withAlpha('#ffe9b0', 0.5 + 0.5 * u);
              ctx.lineWidth = Math.max(1, 2 * S);
              ctx.beginPath();
              ctx.moveTo(mx - sp2, my); ctx.lineTo(mx + sp2, my);
              ctx.moveTo(mx, my - sp2); ctx.lineTo(mx, my + sp2);
              ctx.stroke();
            } else {
              const fu = Math.min(1, Math.max(0, (e.meteorT - (m.t0 + mt.tele)) / mt.fall));
              const y0 = my - 220 * S * (1 - fu); // the star falls from above to the spot
              // b59.28 (AC): the fall reads as a METEOR now — a comet tail
              // trailing ABOVE the star (where it came from) that GROWS over
              // the fall, and a crisp 5-point star head (the world's own
              // star language) leading down. The old 3px line down to the
              // spot read as a targeting wire, not a fall; the ring +
              // crosshair already own "it lands there", the streak owns
              // "it is falling".
              const tail = (24 + 110 * fu) * S; // grows as it accelerates
              const gr = ctx.createLinearGradient(mx, y0 - tail, mx, y0);
              gr.addColorStop(0, 'rgba(255,233,176,0)');
              gr.addColorStop(1, 'rgba(255,233,176,0.85)');
              ctx.save();
              ctx.strokeStyle = gr;
              ctx.lineWidth = Math.max(2, 5 * S);
              ctx.lineCap = 'round';
              ctx.beginPath(); ctx.moveTo(mx, y0 - tail); ctx.lineTo(mx, y0); ctx.stroke();
              ctx.restore();
              this.star(mx, y0, 5, (7 + 3 * fu) * S, (3 + 1.5 * fu) * S, Math.PI / 2, '#ffe9b0', 0.95);
              this.core(mx, y0, 4 * S, '#fff6d8');
            }
          }
        }
        // b59.28 (FE act): THE HORNET CALLS THE BLOOM — the seed pods: a
        // small sprout GROWS at each marked spot over the tell (the garden's
        // fairness grammar: you watch it before it breaks ground).
        if (e.bloomPts) {
          const bl = CFG.warden.acts.bloom;
          const u = Math.min(1, Math.max(0, 1 - e.stateT / bl.tell)); // grows over the tell
          for (const bp of e.bloomPts) {
            const bx = sx(bp.x), by = sy(bp.y);
            const h = (3 + 9 * u) * S;
            ctx.strokeStyle = withAlpha('#4d8f3a', 0.9);
            ctx.lineWidth = Math.max(1, 2 * S);
            ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx, by - h); ctx.stroke();
            ctx.fillStyle = withAlpha('#9dff70', 0.35 + 0.6 * u);
            ctx.beginPath(); ctx.arc(bx, by - h - 2 * S, (2 + 3 * u) * S, 0, TAU); ctx.fill();
          }
        }
        // b59.37: the base pool's zones — the drops, the floor fields,
        // the lunge trail. The universal red hazard code carries them
        // all (a Warden telegraph is always red; white = the last call).
        if (e.drops) {
          // b59.41: THE CAVE DROPS — a scorch disc under your feet with a
          // pie-clock fuse (the answer: walk out). The pie DRAINS as the
          // fuse runs (the field's visual language); the burn is white-hot.
          const sw = CFG.warden.acts.sweep;
          const pulse = 0.5 + 0.5 * Math.sin(this.bgTime * 8);
          for (const d of e.drops) {
            const zx = sx(d.x), zy = sy(d.y), zr = d.size / 2 * S;
            if (!d.live) continue;
            if (d.done) {
              if (d.popT > 0) { // the burn: white-hot, fading fast
                const u = 1 - Math.max(0, d.popT) / sw.flash;
                ctx.fillStyle = withAlpha('#ffffff', (0.45 * (1 - u)) * ph);
                ctx.beginPath(); ctx.arc(zx, zy, zr * (0.9 + 0.15 * u), 0, TAU); ctx.fill();
              }
              continue;
            }
            const frac = Math.max(0, Math.min(1, 1 - d.t / (d.fuse || sw.fuse))); // 1→0 as the fuse burns (b59.161: chain discs run chainFuse — the pie must match)
            ctx.fillStyle = withAlpha('#ff5252', (0.07 + 0.10 * (1 - frac)) * ph);
            ctx.beginPath(); ctx.arc(zx, zy, zr, 0, TAU); ctx.fill();
            ctx.strokeStyle = withAlpha('#ff5252', (0.40 + 0.30 * (1 - frac)) * ph);
            ctx.lineWidth = Math.max(1, 2.5 * S);
            ctx.beginPath(); ctx.arc(zx, zy, zr, 0, TAU); ctx.stroke();
            // the pie clock: it DRAINS — you can see exactly how long you have
            ctx.strokeStyle = withAlpha('#ffe9b0', 0.85 * ph);
            ctx.lineWidth = Math.max(1, 3 * S);
            ctx.beginPath();
            ctx.arc(zx, zy, zr * 0.78, -Math.PI / 2, -Math.PI / 2 + TAU * frac, false);
            ctx.stroke();
          }
        }
        if (e.seam) {
          // b59.41 (the room-verbs): THE CAVE CUTS — a full-arena seam at
          // your position (the cross is a run TOWARD or AWAY from the
          // Warden). b59.45 (device: "telegraph the full AoE clearer"):
          // the band IS the hazard, so the mark sells the band — a soft red
          // danger zone with BRIGHT EDGES at its limits. The old mark drew
          // the band in the same red as the dashed centreline, so the eye
          // locked onto the dashes and the width read as glow, not a
          // boundary. Flash: the band burns white-hot for 0.35s.
          const sm = e.seam;
          const a1 = e.state === 'seamMark';
          const f1 = e.state === 'seamFlash';
          const pulse = 0.5 + 0.5 * Math.sin(this.bgTime * (a1 ? 8 : 16));
          const X1 = sx(sm.x1), Y1 = sy(sm.y1), X2 = sx(sm.x2), Y2 = sy(sm.y2);
          // the danger band (the width that hurts)
          const bw = Math.max(2, sm.w * S);
          ctx.lineCap = 'round';
          ctx.lineWidth = bw;
          ctx.strokeStyle = withAlpha(f1 ? '#ffffff' : '#ff5252', (a1 ? 0.14 + 0.10 * pulse : 0.95) * ph);
          ctx.beginPath(); ctx.moveTo(X1, Y1); ctx.lineTo(X2, Y2); ctx.stroke();
          if (a1) {
            // the lethal boundary: bright edges at the band's limits — the
            // "get fully across these and you are clear" read (a body half-in
            // still bites: the hit runs one body-radius past the edge, the
            // deck's body-overlap rule)
            const ddx = X2 - X1, ddy = Y2 - Y1;
            const dl = Math.hypot(ddx, ddy) || 1;
            const ox = (-ddy / dl) * (bw / 2), oy = (ddx / dl) * (bw / 2);
            ctx.lineCap = 'butt';
            ctx.strokeStyle = withAlpha('#ff9090', (0.5 + 0.3 * pulse) * ph);
            ctx.lineWidth = Math.max(1, 2 * S);
            ctx.beginPath(); ctx.moveTo(X1 + ox, Y1 + oy); ctx.lineTo(X2 + ox, Y2 + oy); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(X1 - ox, Y1 - oy); ctx.lineTo(X2 - ox, Y2 - oy); ctx.stroke();
            // the charge line on top: dashed, the anchor
            ctx.lineCap = 'round';
            ctx.setLineDash([12 * S, 10 * S]);
            ctx.strokeStyle = withAlpha('#ff5252', (0.55 + 0.35 * pulse) * ph);
            ctx.lineWidth = Math.max(1, 2.5 * S);
            ctx.beginPath(); ctx.moveTo(X1, Y1); ctx.lineTo(X2, Y2); ctx.stroke();
            ctx.setLineDash([]);
          }
          ctx.lineCap = 'butt';
        }
        if (e.fieldZones) {
          const fd = CFG.warden.acts.field;
          for (const z of e.fieldZones) {
            if (!z.shown) continue; // b59.99: the floor appears zone by zone
            const zx = sx(z.x), zy = sy(z.y);
            if (z.popped) {
              if (z.popT > 0) { // the pop: a white flash ring off the zone
                const u = 1 - z.popT / 0.25;
                ctx.strokeStyle = withAlpha('#ffffff', 0.7 * (1 - u) * ph);
                ctx.lineWidth = Math.max(1, 3 * S);
                ctx.beginPath(); ctx.arc(zx, zy, fd.r * (0.5 + 0.8 * u) * S, 0, TAU); ctx.stroke();
              }
              continue;
            }
            // the countdown: a pie clock that DRAINS as the zone's fuse
            // runs out (b59.99: every fuse is the same 1.0s — the pie
            // shows how long THIS zone has been on the floor).
            const frac = Math.max(0, Math.min(1, z.t / fd.fuse));
            ctx.fillStyle = withAlpha('#ff5252', (0.08 + 0.10 * (1 - frac)) * ph);
            ctx.beginPath(); ctx.arc(zx, zy, fd.r * S, 0, TAU); ctx.fill();
            ctx.strokeStyle = withAlpha('#ff5252', 0.45 * ph);
            ctx.lineWidth = Math.max(1, 2 * S);
            ctx.beginPath(); ctx.arc(zx, zy, fd.r * S, 0, TAU); ctx.stroke();
            ctx.strokeStyle = withAlpha('#ffe9b0', 0.8 * ph);
            ctx.lineWidth = Math.max(1, 2.5 * S);
            ctx.beginPath();
            ctx.arc(zx, zy, fd.r * 0.72 * S, -Math.PI / 2, -Math.PI / 2 + TAU * frac, false);
            ctx.stroke();
          }
        }
        if (e.echoZones) {
          const ec = CFG.warden.acts.echo;
          for (const z of e.echoZones) {
            const zx = sx(z.x), zy = sy(z.y);
            if (z.popped) {
              if (z.popT > 0) {
                const u = 1 - z.popT / 0.25;
                ctx.strokeStyle = withAlpha('#ffffff', 0.6 * (1 - u) * ph);
                ctx.lineWidth = Math.max(1, 2.5 * S);
                ctx.beginPath(); ctx.arc(zx, zy, ec.r * (0.5 + 0.8 * u) * S, 0, TAU); ctx.stroke();
              }
              continue;
            }
            // the trail zone: a small red ring that BLINKS in its final
            // beat (the "it pops NEXT" call).
            const bl = z.t < 0.3 ? 0.5 + 0.5 * Math.sin(this.bgTime * 24) : 0;
            ctx.fillStyle = withAlpha('#ff5252', (0.07 + 0.15 * bl) * ph);
            ctx.beginPath(); ctx.arc(zx, zy, ec.r * S, 0, TAU); ctx.fill();
            ctx.strokeStyle = withAlpha(bl > 0.9 ? '#ffffff' : '#ff5252', (0.4 + 0.5 * bl) * ph);
            ctx.lineWidth = Math.max(1, 2 * S);
            ctx.beginPath(); ctx.arc(zx, zy, ec.r * S, 0, TAU); ctx.stroke();
          }
        }
      // --- b59.38: the twelve world signatures -------------------------
      // The same hazard code as every Warden telegraph (universal red;
      // white = the last call), worn in the world's own form.
      if (e.state === 'bleed') {
        // b59.179 (device: "just appears without any pre-indication"):
        // THE DRIp — the blot's pre-ink. A stain forms on the paper at
        // the locked point, the pool's OWN size (r0) and colours (the
        // ink #241a3d, the lavender rim #8a6fc0 — the landing pool is
        // exactly this shape grown on), wobble = the blot's own aperiodic
        // edge (seeded once at the cast). Frame-one pixels; the audio
        // was the whole tell before, which is against the rules.
        const bl = CFG.warden.acts.bleed;
        const u = 1 - Math.max(0, e.stateT) / bl.tele; // 0→1 across the tell
        const bx = sx(e.bleedX), by = sy(e.bleedY);
        const wob = e.bleedWob || [], n = wob.length || 1;
        ctx.beginPath();
        for (let i = 0; i <= n; i++) {
          const a = (i / n) * TAU;
          const rr = bl.r0 * u * (wob[i % n] || 1) * S;
          const X = bx + Math.cos(a) * rr, Y = by + Math.sin(a) * rr;
          if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
        }
        ctx.closePath();
        ctx.fillStyle = withAlpha('#241a3d', (0.28 + 0.26 * u) * ph);
        ctx.fill();
        ctx.strokeStyle = withAlpha('#8a6fc0', (0.5 + 0.35 * u) * ph);
        ctx.lineWidth = Math.max(1, (1.6 + 1.4 * u) * S);
        ctx.stroke();
        // the coffee-ring: a faint outer halo at the pool's FULL grown
        // radius (r1) — the tell says where the ink WILL REACH, not just
        // where it lands (the pool grows r0 → r1 over its grow window and
        // bites where it reaches, so the ring is the threat's true size)
        ctx.strokeStyle = withAlpha('#8a6fc0', (0.16 + 0.2 * u) * ph);
        ctx.lineWidth = Math.max(1, 2 * S);
        ctx.beginPath();
        for (let i = 0; i <= n; i++) {
          const a = (i / n) * TAU;
          const rr = bl.r1 * u * (wob[i % n] || 1) * S;
          const X = bx + Math.cos(a) * rr, Y = by + Math.sin(a) * rr;
          if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
        }
        ctx.closePath();
        ctx.stroke();
        // the nib's drop in the centre, landing
        ctx.fillStyle = withAlpha('#171029', (0.45 + 0.4 * u) * ph);
        ctx.beginPath(); ctx.arc(bx, by, Math.max(2, bl.r0 * 0.24 * u * S), 0, TAU); ctx.fill();
      }
      if (e.pools) {
        // the ember's molten pool / the inkwell's spreading bleed —
        // floor zones that burn on contact while they live.
        for (const z of e.pools) {
          const zx = sx(z.x), zy = sy(z.y);
          if (z.kind === 'molten') {
            // THE SUN SETS: a dark pool with a white-hot rim (the
            // foundry's magma language, a sun that never leaves).
            const pu = 0.6 + 0.4 * Math.sin(this.bgTime * 5);
            ctx.fillStyle = withAlpha('#2a0d04', 0.55 * ph);
            ctx.beginPath(); ctx.arc(zx, zy, z.r * S, 0, TAU); ctx.fill();
            ctx.strokeStyle = withAlpha('#ff7a30', (0.45 + 0.3 * pu) * ph);
            ctx.lineWidth = Math.max(1, 3 * S);
            ctx.beginPath(); ctx.arc(zx, zy, z.r * S, 0, TAU); ctx.stroke();
          } else {
            // THE BLEED: a dark stain that GROWS (the edge is the clock).
            ctx.fillStyle = withAlpha('#241a3d', 0.5 * ph);
            ctx.beginPath(); ctx.arc(zx, zy, z.r * S, 0, TAU); ctx.fill();
            ctx.strokeStyle = withAlpha('#8a6fc0', 0.5 * ph);
            ctx.lineWidth = Math.max(1, 2 * S);
            ctx.beginPath(); ctx.arc(zx, zy, z.r * S, 0, TAU); ctx.stroke();
            if (z.growT > 0) { // the spread is a moving rim while it grows
              ctx.strokeStyle = withAlpha('#b9a3e8', 0.6 * ph);
              ctx.setLineDash([Math.max(3, 6 * S), Math.max(3, 5 * S)]);
              ctx.beginPath(); ctx.arc(zx, zy, z.r * S, 0, TAU); ctx.stroke();
              ctx.setLineDash([]);
            }
          }
        }
      }
      if (e.unravelPhants) {
        // THE BODY UNRAVELS — three ghost segments, three locked lines.
        // The lines are the tells (the charge's line grammar ×3); a
        // fired line burns bright for a beat (the dart is on its way).
        const un = CFG.warden.acts.unravel;
        const tell = e.state === 'unravel';
        for (const pho of e.unravelPhants) {
          const px = sx(pho.x), py = sy(pho.y);
          const a = pho.ang;
          const L = 380 * S;
          const firedGlow = (!tell && pho.fired) ? Math.max(0, 1 - (e.unravelT - pho.t) / 0.4) : 0;
          ctx.strokeStyle = withAlpha(firedGlow > 0.4 ? '#ffffff' : '#ff5252', (tell ? 0.45 : 0.25 + 0.6 * firedGlow) * ph);
          ctx.lineWidth = Math.max(1, (tell ? 2 : 3) * S);
          ctx.setLineDash(tell ? [Math.max(4, 6 * S), Math.max(4, 5 * S)] : []);
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + Math.cos(a) * L, py + Math.sin(a) * L);
          ctx.stroke();
          ctx.setLineDash([]);
          // the segment: a small ghost body (a piece of the body, not a
          // new creature — dimmed, the world's own neon).
          this.core(px, py, r * 0.45, withAlpha('#8fb4ff', (0.5 + 0.3 * Math.sin(this.bgTime * 8)) * ph));
        }
      }
      if (e.state === 'stillness') {
        // THE STILLNESS — the room holds its breath: a frost bloom
        // spreads from the Warden (the hold is the tell; the fast
        // lunge is the tax). The pale blue is the world's own cold.
        const st = CFG.warden.acts.stillness;
        const u = 1 - Math.max(0, e.stateT) / st.hold; // 0→1 across the hold
        const rr = (30 + 150 * u) * S;
        ctx.strokeStyle = withAlpha('#9fd8ff', (0.5 * (1 - u * 0.5)) * ph);
        ctx.lineWidth = Math.max(1, 3 * S);
        ctx.beginPath(); ctx.arc(x, y, rr, 0, TAU); ctx.stroke();
        ctx.fillStyle = withAlpha('#9fd8ff', 0.05 * ph);
        ctx.beginPath(); ctx.arc(x, y, rr, 0, TAU); ctx.fill();
      }
      if (e.state === 'cloak') {
        // THE CLOAK — the fade-out: a void ripple where the Deep One
        // was (the body itself fades in the draw above).
        const cl = CFG.warden.acts.cloak;
        const u = 1 - Math.max(0, e.stateT) / (cl.vanish + (cl.holdFreeze || 0)); // b59.176: the total clock (the ripple + swell run the full 1.3s)
        ctx.strokeStyle = withAlpha('#7a86a8', (0.5 * (1 - u)) * ph);
        ctx.lineWidth = Math.max(1, 2.5 * S);
        ctx.beginPath(); ctx.arc(x, y, r * (1 + 1.6 * u) * S, 0, TAU); ctx.stroke();
        // b59.62 (device: "indicate where the warden will reappear") +
        // b59.63 ("have it move to where it will reappear — as if you
        // can see it burrowed") + b59.64 ("let it chase you a bit"):
        // the LURE burrows AND CHASES. The angler's lure light IS the
        // reappearance mark — it leaves the vanish point and pursues the
        // "behind the player" point (entities.js e.cloakX/Y), with its
        // trail drawn as a dashed seam. When you run, the seam curves:
        // you watch it try to catch you. The surfacing pool sits on the
        // light — that's where it comes up, and it's always current.
        // Watch the light, run the other way.
        if (e.cloakX !== undefined) {
          const mx = sx(e.cloakX), my = sy(e.cloakY);
          // the seam already burrowed — the mark's own trail (it curves
          // when the player runs; the old fixed-line lerp is gone).
          // b59.86: 0.28 → 0.5 — the path reads on the dark, not just on
          // a bright monitor. b59.89 (player: "while the light is moving,
          // the Warden should disappear completely"): the body's ph now
          // hits 0 mid-vanish, so the lure + seam ride their OWN alpha
          // (full), never the body's.
          if (e.cloakTrail && e.cloakTrail.length > 1) {
            ctx.strokeStyle = withAlpha(e.color, 0.5);
            ctx.lineWidth = Math.max(1, 2.5 * S);
            ctx.setLineDash([6 * S, 9 * S]);
            ctx.beginPath();
            ctx.moveTo(sx(e.cloakTrail[0].x), sy(e.cloakTrail[0].y));
            for (const t of e.cloakTrail) ctx.lineTo(sx(t.x), sy(t.y));
            ctx.stroke();
            ctx.setLineDash([]);
          }
          // b59.89 (player: "I don't want a red ring. I want a large soft
          // float projectile that moves from where he is to where he
          // appears, as if he's burrowing"): the COUNTDOWN RING is CUT.
          // The tell is now ONE BRIGHT FOCUSED ORB — full white out past
          // the middle, a fast fade, no tail (player calls: "too subtle"
          // → "very visible" → "smaller and more focused but bright" →
          // "smaller and stronger"). The lure emits its OWN light (not
          // tinted with the Warden's dark body colour, which dies on this
          // world's black), at FULL alpha — the body is gone while it
          // moves, the light is all that's left. Base size tracks the
          // sting's reach (stingSpeed × stingLife) and it swells as the
          // vanish runs out (the old surfacing pool, absorbed into the
          // glow): the growing size is the countdown.
          // b59.89 player calls: "smaller and stronger" → "not that
          // bright" — a compact ball, white out to 70% (the bright body),
          // fast hard fade, but toned DOWN from blown-out white: a bright
          // light, not a flash.
          const reach = cl.stingSpeed * cl.stingLife;
          const halo = reach * (1 + 0.15 * u) * S * 0.75;
          const og = ctx.createRadialGradient(mx, my, 0, mx, my, halo);
          og.addColorStop(0, withAlpha('#ffffff', 0.8));
          og.addColorStop(0.7, withAlpha('#ffffff', 0.6));
          og.addColorStop(1, withAlpha('#9fd4ff', 0));
          ctx.fillStyle = og;
          ctx.beginPath(); ctx.arc(mx, my, halo, 0, TAU); ctx.fill();
          // the bright core — the lure itself.
          const lr = (28 + 10 * u) * S;
          ctx.fillStyle = withAlpha('#ffffff', 0.85);
          ctx.beginPath(); ctx.arc(mx, my, Math.max(1, lr), 0, TAU); ctx.fill();
        }
      }
      if (e.pinballs) {
        // THE GUMDROP PINBALL — three candy bodies (a gumdrop: a soft
        // round body, a sugar rim, a highlight) that ricochet.
        const pb = CFG.warden.acts.pinball;
        for (const b of e.pinballs) {
          const bx = sx(b.x), by = sy(b.y);
          ctx.fillStyle = withAlpha('#ff5f7a', 0.85 * ph);
          ctx.beginPath(); ctx.arc(bx, by, pb.r * S, 0, TAU); ctx.fill();
          ctx.strokeStyle = withAlpha('#ffffff', 0.7 * ph);
          ctx.lineWidth = Math.max(1, 2 * S);
          ctx.beginPath(); ctx.arc(bx, by, pb.r * S, 0, TAU); ctx.stroke();
          this.core(bx - pb.r * 0.3 * S, by - pb.r * 0.35 * S, pb.r * 0.22 * S, '#ffffff');
        }
      }
      if (e.state === 'nestTell') {
        // THE NEST — the marked spot SPROUTS (the garden's grammar:
        // you watch it before it is a body).
        const u = 1 - Math.max(0, e.stateT) / 0.8;
        const nx = sx(e.nestX), ny = sy(e.nestY);
        const h = (3 + 11 * u) * S;
        ctx.strokeStyle = withAlpha('#4d8f3a', 0.9 * ph);
        ctx.lineWidth = Math.max(1, 2 * S);
        ctx.beginPath(); ctx.moveTo(nx, ny); ctx.lineTo(nx, ny - h); ctx.stroke();
        ctx.fillStyle = withAlpha('#9dff70', (0.35 + 0.5 * u) * ph);
        ctx.beginPath(); ctx.ellipse(nx, ny - h - 2 * S, (3 + 6 * u) * S, (2 + 4 * u) * S, 0, 0, TAU); ctx.fill();
      }
      if (e.state === 'gazeLock') {
        // THE IDOL'S GAZE — the locked line AND the locked SPOT
        // (b59.46 device fold: "no telegraph, it just damages me"). The
        // old 1–2px line was unreadable at phone scale. Now: a dark
        // underlay for value contrast on any floor, a bright red core
        // that charges white-hot at the end, and a pulsing marker at the
        // locked point (where the player WAS — the line does not follow).
        // Step off the line, or dash out of the spot.
        const gz = CFG.warden.acts.gaze;
        const u = 1 - Math.max(0, e.stateT) / gz.lock;
        const hot = u > 0.75; // the bolt is already flying by the time it hits white
        const ax = sx(e.gazeX), ay = sy(e.gazeY);
        // the channel: underlay + core
        ctx.strokeStyle = withAlpha('#140a0a', 0.55 * ph);
        ctx.lineWidth = Math.max(3, (6 + 5 * u) * S);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ax, ay); ctx.stroke();
        ctx.strokeStyle = withAlpha(hot ? '#ffffff' : '#ff5252', (0.55 + 0.45 * u) * ph);
        ctx.lineWidth = Math.max(1.5, (3 + 3 * u) * S);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ax, ay); ctx.stroke();
        // the locked spot (the player's position at the tell — it doesn't follow)
        const pu = 1 + 0.25 * Math.sin(this.bgTime * 14);
        ctx.strokeStyle = withAlpha(hot ? '#ffffff' : '#ff5252', (0.5 + 0.4 * u) * ph);
        ctx.lineWidth = Math.max(1.5, 2 * S);
        ctx.beginPath(); ctx.arc(ax, ay, 11 * S * pu, 0, TAU); ctx.stroke();
        const cr = (15 * pu) * S;
        ctx.beginPath();
        ctx.moveTo(ax - cr, ay); ctx.lineTo(ax + cr, ay);
        ctx.moveTo(ax, ay - cr); ctx.lineTo(ax, ay + cr);
        ctx.stroke();
      }
      if (e.state === 'ballStand' || e.state === 'ballSwim') {
        // THE SHARK CIRCLES (b59.67 device redesign) — the LARGE red
        // ring at the lap radius, around the locked centre. It fades in
        // across the stand (the tell) and holds through the swim — the
        // shark laps ON this line, so the ring is where the body bites.
        // The middle (inside) and outside are both clean: stand in the
        // middle, or swim out past the ring.
        const bb = CFG.warden.acts.ball;
        const bx2 = sx(e.ballX), by2 = sy(e.ballY);
        const lu = e.state === 'ballStand' ? 1 - Math.max(0, e.stateT) / bb.stand : 1; // fades in across the stand
        const da = (0.35 + 0.45 * Math.min(1, lu)) * ph;
        ctx.strokeStyle = withAlpha('#ff5252', da);
        ctx.lineWidth = Math.max(1.5, (2.5 + 2 * Math.min(1, lu)) * S);
        ctx.setLineDash([Math.max(4, 7 * S), Math.max(3, 5 * S)]);
        ctx.beginPath(); ctx.arc(bx2, by2, bb.ringR * S, 0, TAU); ctx.stroke();
        ctx.setLineDash([]);
      }
      if (e.forkA) {
        // b59.179 (player, device: "it doesn't need a red indicator on
        // it, it is the indicator ... it should be huge and wide, just
        // the head of the fork, bigger than the warden"): THE FORK HEAD
        // — no handle, no red. Just the head: a huge 4-tine fork whose
        // drawn span IS the sim's bite (fk.lead ± fk.half ahead of the
        // body centre = a 272px circle — the head is 272 long × 272
        // wide, over 3× the Warden's 80px body), tines-first. The steel
        // silhouette crossing the room at 330 px/s IS the tell
        // (b59.129's "the crossing is the telegraph", now without the
        // red-hot comb that read as a second indicator).
        const f = e.forkA;
        const fk = CFG.warden.acts.fork; // the hazard zone — sim and draw share one number
        const ang = Math.atan2(f.dy, f.dx);
        ctx.save(); ctx.translate(sx(e.forkX), sy(e.forkY)); ctx.rotate(ang);
        const H = 2 * fk.half * S;   // head length along travel: the bite circle's diameter (0..2·half)
        const Wd = 2 * fk.half * S;  // head width across: the bite circle's diameter (±half)
        const nT = 4, gap = 0.14 * Wd, tw = (Wd - (nT - 1) * gap) / nT;
        const neck = (fk.tail || 24) * S; // the short neck stub behind the body centre
        // one closed silhouette: neck -> back plate -> the tine zigzag
        // (tip at H, square) -> back plate -> neck. The tines run 0.12H
        // (past the plate) to H — the drawn head's front is the bite's
        // front (2·half), its width the bite's width.
        const sil = [[-neck, -0.2 * Wd], [0, -0.5 * Wd], [0.12 * H, -0.5 * Wd]];
        for (let i = 0; i < nT; i++) {
          const y0 = -0.5 * Wd + i * (tw + gap);
          sil.push([0.12 * H, y0], [H, y0], [H, y0 + tw], [0.12 * H, y0 + tw]);
          if (i < nT - 1) sil.push([0.12 * H, y0 + tw + gap]);
        }
        sil.push([0.12 * H, 0.5 * Wd], [0, 0.5 * Wd], [-neck, 0.2 * Wd]);
        fillPoly(ctx, sil, '#cdd6de'); strokePoly(ctx, sil, Math.max(1.5, 2.5 * S), '#2a3038');
        // the glint: one bright line up each tine (steel, not heat)
        ctx.strokeStyle = withAlpha('#f4f8fc', 0.5 * ph);
        ctx.lineWidth = Math.max(1, 1.6 * S);
        for (let i = 0; i < nT; i++) {
          const y0 = -0.5 * Wd + i * (tw + gap);
          ctx.beginPath();
          ctx.moveTo(0.2 * H, y0 + tw * 0.35);
          ctx.lineTo(H * 0.92, y0 + tw * 0.35);
          ctx.stroke();
        }
        ctx.restore();
      }
      if (e.chalkR > 0 && (e.state === 'chalkMark' || e.state === 'chalkShrink')) {
        // THE CHALK CIRCLE — b59.131 (player, device: "unremarkable,
        // just looks like another AoE"): the circle is SCRIBBLED, not
        // drawn — two hand-drawn passes around the lock (a student
        // circling a term twice), each with its own wobble precomputed
        // at the mark (e.chalkWob / e.chalkWob2 — stable across frames),
        // a faint dust fill, chalk specks on the stroke, and the ×
        // where the math detonates. Chalk is the FORM: a smooth ring
        // reads as "another AoE", a scrawl reads as chalk on a board.
        const ch = CFG.warden.acts.chalk;
        const cx = sx(e.chalkX), cy = sy(e.chalkY);
        const u = 1 - (e.chalkR - ch.r1) / (ch.r0 - ch.r1); // 0→1 as it shrinks
        const a0 = e.chalkA0 || 0;
        const n = e.chalkWob ? e.chalkWob.length : 26;
        // one hand-drawn pass: a closed wobbly polyline (falls back to a
        // plain ring when a fixture pin set no scrawl)
        const pass = (w, r, col, a, lw) => {
          ctx.strokeStyle = withAlpha(col, a);
          ctx.lineWidth = Math.max(1, lw);
          ctx.beginPath();
          for (let i = 0; i <= n; i++) {
            const ang = a0 + (i / n) * TAU;
            const rr = r * (w ? w[i % n] : 1);
            const X = cx + Math.cos(ang) * rr, Y = cy + Math.sin(ang) * rr;
            if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
          }
          ctx.closePath(); ctx.stroke();
        };
        if (e.state === 'chalkShrink') pass(e.chalkWob, ch.r0 * S, '#f4f6ff', 0.18 * ph, 1.5 * S); // the starting ring, ghosted
        // the scrawl: two passes at the live radius (the second one
        // thinner and fainter — the hand going round a second time)
        pass(e.chalkWob, e.chalkR * S, u > 0.8 ? '#ffffff' : '#f4f6ff', (0.55 + 0.4 * u) * ph, (2.5 + 1.5 * u) * S);
        if (e.chalkWob2) pass(e.chalkWob2, e.chalkR * 0.985 * S, '#f4f6ff', (0.3 + 0.3 * u) * ph, (1.5 + u) * S);
        // the dust fill (the wobbly interior, faint)
        ctx.fillStyle = withAlpha('#f4f6ff', (0.03 + 0.08 * u) * ph);
        ctx.beginPath();
        for (let i = 0; i <= n; i++) {
          const ang = a0 + (i / n) * TAU;
          const rr = e.chalkR * S * (e.chalkWob ? e.chalkWob[i % n] : 1);
          const X = cx + Math.cos(ang) * rr, Y = cy + Math.sin(ang) * rr;
          if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
        }
        ctx.closePath(); ctx.fill();
        // chalk specks riding the stroke (derived from the wobble — no
        // per-frame randomness)
        ctx.fillStyle = withAlpha('#f4f6ff', (0.35 + 0.3 * u) * ph);
        for (let i = 0; i < 8; i++) {
          const ang = a0 + ((i * 3 + 1) % n) / n * TAU;
          const rr = e.chalkR * S * (1.08 + 0.35 * ((e.chalkWob ? e.chalkWob[(i * 3 + 1) % n] : 1) - 1) / 0.055 * 0.055);
          ctx.beginPath(); ctx.arc(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr, Math.max(0.8, 1.1 * S), 0, TAU); ctx.fill();
        }
        // the × where the math detonates — the centre of the equation
        const xm = 7 * S;
        ctx.strokeStyle = withAlpha('#f4f6ff', (0.45 + 0.45 * u) * ph);
        ctx.lineWidth = Math.max(1, 1.8 * S);
        ctx.beginPath();
        ctx.moveTo(cx - xm, cy - xm); ctx.lineTo(cx + xm, cy + xm);
        ctx.moveTo(cx + xm, cy - xm); ctx.lineTo(cx - xm, cy + xm);
        ctx.stroke();
      }
      if ((e.state === 'whipWind' || e.state === 'whipSwing')) {
        // THE TAIL WHIP — a crescent around the boss's own body. The
        // windup draws the sector (the tell: it aims at where you are);
        // the swing fills it as it sweeps (one hit for the whole arc).
        const wh = CFG.warden.acts.whip;
        const wind = e.state === 'whipWind';
        const a0 = wind ? e.whipAng0 : e.whipCur;
        const u = wind ? 1 - Math.max(0, e.stateT) / wh.windup : 1;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.arc(x, y, wh.r * S, a0 - wh.arc / 2, a0 + wh.arc / 2);
        ctx.closePath();
        ctx.fillStyle = withAlpha('#ff5252', (wind ? 0.05 + 0.08 * u : 0.14) * ph);
        ctx.fill();
        ctx.strokeStyle = withAlpha(wind ? '#ff5252' : '#ffffff', (wind ? 0.4 + 0.4 * u : 0.8) * ph);
        ctx.lineWidth = Math.max(1, 2.5 * S);
        ctx.stroke();
      }
        // A2+ shockwave telegraph: the FULL SWEEP zone, charging as stateT
        // winds down. b59.69 (player): the sweep is sized to the far rim, so
        // the telegraph shows the whole room it will cross — the size IS the
        // read (the answer is the dash, not the radius).
        if (e.state === 'shockwave') {
          const swT = 1 - Math.max(0, e.stateT) / CFG.warden.shockwave.telegraph;
          const a = this.game.arena;
          const swR = (a ? Math.hypot(e.x - a.x, e.y - a.y) + a.r : CFG.warden.shockwave.radius) * S;
          // A faint filled disc sells "the GROUND is the zone" (the charge telegraph
          // is a line; this is an area). Floors raised over the depth-6+ green tint.
          // b59.114 (audit, FE): the rim now holds the FRAME-1 FLOOR
          // (CFG.warden.tellFloor = 0.35, the b59.112 strike grammar) from
          // windup frame one — the old 0.18 start put the primary boundary
          // dimmest exactly at the announcement (the last b59.112-pattern
          // instance in the campaign). The disc stays faint: the GROUND is
          // the zone, the rim carries the read.
          ctx.fillStyle = withAlpha('#ff5252', (0.06 + 0.10 * swT) * ph);
          ctx.beginPath(); ctx.arc(x, y, swR, 0, TAU); ctx.fill();
          ctx.strokeStyle = withAlpha('#ff5252', (CFG.warden.tellFloor + 0.30 * swT) * ph);
          ctx.lineWidth = Math.max(1, 5 * S);
          ctx.beginPath(); ctx.arc(x, y, swR, 0, TAU); ctx.stroke();
        }
        // R59.20 (FE): the Tempest's STRIKE — the locked channel. A random
        // angle through the player's LAST position (the ring marks where
        // you WERE); the 0.8s windup is the CROSS window, so the universal
        // red hazard code carries it (a Warden telegraph is always red).
        if (e.state === 'strike') {
          const st = CFG.warden.acts.strike;
          const swT = 1 - Math.max(0, e.stateT) / st.windup; // 0 → 1 as it charges
          const tx = x + (e.strikeX - e.x) * S, ty = y + (e.strikeY - e.y) * S;
          // QA b59.20 fold: a constant 1500 left the tip visible mid-air on
          // ≥1440p windows — cover the view half-diagonal + the player's
          // windup displacement (~232 units), so the band always runs
          // corner to corner.
          const L = (Math.hypot(this.game.viewW, this.game.viewH) / (2 * this.vs) + 300) * S;
          // b59.112 (device: "I don't know what their attack was — it made
          // a noise and then the screen flashed red"): the old band was
          // 10% alpha for the first half of the windup and a pale-pink
          // 3px core the second — on a phone it did not exist. The channel
          // is now RED FROM FRAME ONE: a solid hazard band (α floor 0.35)
          // with bright lethal BOUNDARY EDGES at its limits (the seam
          // grammar — "get fully across these and you are clear"), a
          // pulsing CROSS at the locked spot (the gaze grammar — where the
          // player WAS), and a white-hot core in the final 0.3s. In-world
          // only — the red-EDGE reservation is untouched (no border flash).
          const ch = Math.max(0, (swT - 0.625) / 0.375);
          const pulse = 0.5 + 0.5 * Math.sin(this.bgTime * 10);
          // the marked spot: the danger zone where the player WAS
          ctx.fillStyle = withAlpha('#ff5252', (0.10 + 0.12 * swT) * ph);
          ctx.beginPath(); ctx.arc(tx, ty, (st.width / 2 + 16) * S, 0, TAU); ctx.fill();
          // the pulsing cross at the locked point (gaze pattern)
          const pu = 1 + 0.25 * Math.sin(this.bgTime * 14);
          ctx.strokeStyle = withAlpha(ch > 0 ? '#ffffff' : '#ff5252', (0.6 + 0.3 * pulse) * ph);
          ctx.lineWidth = Math.max(1.5, 2 * S);
          ctx.beginPath(); ctx.arc(tx, ty, (st.width / 2 + 8) * S * pu, 0, TAU); ctx.stroke();
          const cr = (st.width / 2 + 16) * S * pu;
          ctx.beginPath();
          ctx.moveTo(tx - cr, ty); ctx.lineTo(tx + cr, ty);
          ctx.moveTo(tx, ty - cr); ctx.lineTo(tx, ty + cr);
          ctx.stroke();
          // b59.176 (player, device: "the 90° is not indicated before
          // hand"): BOTH bolts telegraph — b59.158's cross hits as two
          // perpendicular channels, but the windup drew only the first.
          // Same band, seam edges and white-hot core, per angle; the marked
          // spot above stays single (it's the crossing, not a bolt).
          for (const ang of [e.strikeAng, e.strikeAng + Math.PI / 2]) {
            const ca = Math.cos(ang), sa = Math.sin(ang);
            // the channel: the wide RED band — visible from frame one, charging
            ctx.strokeStyle = withAlpha('#ff5252', (CFG.warden.tellFloor + 0.30 * swT + 0.20 * ch) * ph); // b59.114: reads the shared frame-1 floor (was the 0.35 literal — same value, one source now)
            ctx.lineWidth = Math.max(2, st.width * S);
            ctx.beginPath();
            ctx.moveTo(tx - ca * L, ty - sa * L);
            ctx.lineTo(tx + ca * L, ty + sa * L);
            ctx.stroke();
            // the lethal boundary edges at the band's limits (seam grammar)
            const nx = -sa, ny = ca, hw = (st.width / 2) * S;
            ctx.strokeStyle = withAlpha('#ff9090', (0.55 + 0.35 * pulse) * ph);
            ctx.lineWidth = Math.max(1, 2 * S);
            ctx.beginPath();
            ctx.moveTo(tx - ca * L + nx * hw, ty - sa * L + ny * hw);
            ctx.lineTo(tx + ca * L + nx * hw, ty + sa * L + ny * hw);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(tx - ca * L - nx * hw, ty - sa * L - ny * hw);
            ctx.lineTo(tx + ca * L - nx * hw, ty + sa * L - ny * hw);
            ctx.stroke();
            // the white-hot core in the final 0.3s (the sky is about to break)
            if (ch > 0) {
              ctx.strokeStyle = withAlpha('#ffffff', (0.40 + 0.50 * ch) * ph);
              ctx.lineWidth = Math.max(1.5, 3 * S);
              ctx.beginPath();
              ctx.moveTo(tx - ca * L, ty - sa * L);
              ctx.lineTo(tx + ca * L, ty + sa * L);
              ctx.stroke();
            }
          }
        }
        const pp = this.game.player;
        // wind-up: a dashed line that tracks you, so the charge is dodgeable
        if (e.state === 'telegraph') {
          // b59.28 (FE act): Vector Split's HOLD shows the LOCKED line
          // (the ∞ already knows where it's going) — not a re-aim at you.
          const a = e.holdAng !== undefined ? e.holdAng : Math.atan2(pp.y - e.y, pp.x - e.x);
          ctx.save();
          ctx.setLineDash([12 * S, 9 * S]);
          ctx.strokeStyle = withAlpha('#ff5252', 0.7);
          ctx.lineWidth = Math.max(1, 5 * S * (e.scoop ? CFG.warden.acts.scoop.radiusMul : 1)); // R59.20: the ladle is WIDE (the scoop twist is UNCLAIMED inventory — the branch is dead until a claim returns, b59.114 audit)
          ctx.beginPath();
          ctx.moveTo(x + Math.cos(a) * (r + 6) * S, y + Math.sin(a) * (r + 6) * S);
          ctx.lineTo(x + Math.cos(a) * (r + 156) * S, y + Math.sin(a) * (r + 156) * S);
          ctx.stroke();
          ctx.restore();
        }
        // charge: the full lunge path (b59.28: the sting's short needle and
        // the ember sun's rushing charge draw their own true lengths)
        if (e.state === 'charge') {
          // b59.114 (audit, FE+QA): stillLunge joined the chain — the old
          // line drew 560×1×0.55 = 308px for a lunge that actually runs
          // 560×1.6×0.5 = 448px (the line lied 140px short at the exact
          // moment "am I past its end?" matters).
          const cs = e.scoop ? CFG.warden.acts.scoop.speedMul
            : e.thrust ? CFG.warden.acts.thrust.speedMul
            : e.emberTrail ? CFG.warden.acts.embertrail.speedMul
            : e.stillLunge ? CFG.warden.acts.stillness.speedMul
            : 1;
          const cd = e.thrust ? CFG.warden.acts.thrust.dur
            : e.stillLunge ? CFG.warden.acts.stillness.dur : 0.55;
          const len = CFG.warden.chargeSpeed * cs * cd * S;
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = withAlpha('#ff5252', 0.7);
          ctx.lineWidth = Math.max(1, 5 * S * (e.scoop ? CFG.warden.acts.scoop.radiusMul : 1));
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + Math.cos(e.charge) * len, y + Math.sin(e.charge) * len);
          ctx.stroke();
          ctx.globalCompositeOperation = 'source-over';
        }
        // (R48: the blind orbit is gone with the dim — the Warden sees in every state.)
        break;
      }
    }

    // b59.71 (device: the white hit-flash ring read as a "shield" stuck to
    // the Warden while spraying — "the white circle that appears on the
    // warden"): REMOVED. The boss's hit feedback is the HP cost itself (the
    // bar, the sink in the fight's length); the small enemies keep their
    // own pop (the 5235 line) — only the Warden's white pain ring goes.
    // e.hitFlash is still set and decayed (harmless, unused here).

    // b59.31 Seismic/Tremor apex: the mark is VISIBLE (FE: an invisible
    // apex poisons the ASCEND moment) — ground-crack arcs under the
    // creature, one arc per stack, warm seismic orange.
    if ((e.markT || 0) > 0) {
      const n = e.tremorN || 1;
      ctx.globalAlpha = Math.min(1, e.markT) * 0.8 * ph;
      ctx.strokeStyle = '#ff8c42';
      ctx.lineWidth = Math.max(1, 2 * S);
      for (let i = 0; i < n; i++) {
        const a0 = this.bgTime * 2 + (i / n) * TAU;
        ctx.beginPath();
        ctx.arc(x, y, r * (1.5 + 0.2 * i) * S, a0, a0 + 1.1);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // b59.162 (player: "there should be some stun indicator"): the universal
    // stun read — three yellow sparks circling over the head while the stun
    // lives (drawn last, over the halo, so it reads on every skin).
    if (e.stunT > 0) this.drawStunSparks(e, x, y, S, r);
    this.drawHpBar(e, x, y, S, color, r * S);
  }

  // b59.162: the stun read itself — the classic "dizzy" motif, three sparks
  // on a flat orbit over the crown. Scaled to the body (the Warden's orbit
  // and sparks run bigger than a mote's). Fast fade-out at the release so
  // the moment of the drop reads.
  drawStunSparks(e, x, y, S, r) {
    const ctx = this.ctx;
    const k = e.kind === 'warden' ? 1.7 : 1;
    const t = this.bgTime * 9;
    const oy = (r + 12 * k) * S;
    ctx.fillStyle = withAlpha('#ffe95c', Math.min(1, e.stunT / 0.1) * 0.95);
    for (let i = 0; i < 3; i++) {
      const a = t + (i / 3) * TAU;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * r * 0.75 * S, y - oy + Math.sin(a) * r * 0.25 * S, Math.max(1.5, 3 * S * k), 0, TAU);
      ctx.fill();
    }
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
    // b59.23 (QA M1): same 1.67 clamp as the glow path — the lunge holds
    // fireCd ≤ 0, and the object skins' lead points scale with `ready`.
    const ready = e.kind === 'spitter' ? Math.min(1.67, Math.max(0, 1 - (e.fireCd - 0.4) / 0.6)) : 0;
    const obj = ((this.skin.shape || {})[e.kind] || {}).object;
    // R59.5 (device): "just considering radius doesn't necessarily solve the
    // problem — the body is basically a few thin lines. Together they will
    // have a decent radius but still effectively take up very few pixels."
    // The INK FLOOR. The dart is the smallest, fastest enemy class — the one
    // you must SEE coming. Every object-dart gets a guaranteed FILLED body
    // capsule along its heading (length 2r + end caps, width 2·r·mass; mass
    // is declared per world in the skin table and Case N gates it). For
    // darts that already draw a solid body the capsule sits under it
    // (invisible); for line-only darts (the bog's mosquito, the storm's
    // rainStreak) it IS the body — the signature detail is drawn on top.
    if (e.kind === 'dart') {
      const dshape = ((this.skin.shape || {}).dart) || {};
      const dm = dshape.mass != null ? dshape.mass : 0.5;
      const hw = Math.max(1.2 * S, r * dm);
      ctx.save(); ctx.translate(x, y); ctx.rotate(e.angle);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(-r * 1.0, 0, hw, Math.PI * 0.5, Math.PI * 1.5);
      ctx.arc(r * 1.0, 0, hw, -Math.PI * 0.5, Math.PI * 0.5);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    switch (obj) {
      // ---- CANDY (the CANDY swarm) ----
      case 'gummy': { // soft gummy wobble + ear bumps
        // R59.21 (N.2 perceived floor): disc 0.8 → 1.0r, ears 0.4 → 0.55r —
        // a GUMMY bear, not a glint (the player's gummy trims to pay).
        // R59.21 AC directive (standing from three grids: "the green ring
        // lollipop still looks food and mimics the ringed pickup"): the
        // white GLOSS STICKER was the treat's tell — a shiny candy disc, a
        // mini pickup. It becomes EYES (the campaign's "eye = alive"
        // grammar, the lollipop precedent): a gummy creature, not a gummy
        // sweet. The smooth ringed warm pickup alone owns "food".
        const p = 1 + 0.08 * Math.sin(t * 5);
        for (const s of [-1, 1]) {
          const pts = discPts(x + s * r * 0.62 * p, y - r * 0.55 * p, r * 0.55 * p);
          fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.5 * S), edge);
        }
        const body = discPts(x, y, r * 1.0 * p);
        fillPoly(ctx, body, color);
        fillPoly(ctx, semiDiscPts(x, y, r * 0.8 * p), mixHex(color, '#000000', 0.4), 0.3);
        strokePoly(ctx, body, Math.max(0.75, 1.5 * S), edge);
        corePx(ctx, x - r * 0.3, y - r * 0.3, r * 0.2, '#ffffff');
        corePx(ctx, x - r * 0.3, y - r * 0.3, r * 0.09, edge);
        corePx(ctx, x + r * 0.3, y - r * 0.3, r * 0.2, '#ffffff');
        corePx(ctx, x + r * 0.3, y - r * 0.3, r * 0.09, edge);
        break; }
      case 'candyArrow': { // licorice dart
        // R59.21 (N.2 perceived floor): 2.6×1.0 → 4.0×2.0 — the licorice
        // stick was 11px wide at the 0.8 scale (a hairline next to the
        // gummy). Now a real candy stick; the scale 0.8 → 1.0 pays the rest.
        const pts = roundedRectPts(x, y, r * 4.0, r * 2.0, r * 0.9, e.angle);
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.5 * S), edge);
        corePx(ctx, x + Math.cos(e.angle) * r * 1.2, y + Math.sin(e.angle) * r * 1.2, r * 0.25, '#ffffff');
        break; }
      case 'lollipop': { // R58.9 AC rework #1: THREAT, NOT TREAT — the smooth
        // disc + gloss sticker was the pickup's "food" language and the
        // row's one-tap miscue. Now: a jagged hard edge (the smooth disc is
        // the treat's tell), a DARK warning swirl (not the light decorative
        // one), and EYES — the campaign's "eye = alive" grammar — where the
        // gloss sticker was. The stick stays: lollipop is a good referent;
        // "food" now belongs to the smooth, ringed, warm pickup alone.
        const rot = t * 0.22;
        line(ctx, x, y + r * 1.0, x, y + r * 1.8, Math.max(1, 2 * S), edge);
        const jag = [];
        for (let i = 0; i < 10; i++) {
          const a = rot * 0.4 + (i / 10) * Math.PI * 2;
          // R59.21 (N.2 perceived floor): jag 1.12/0.84 → 1.28/0.96 — the
          // lollipop is a THREAT with a body, not a glint.
          jag.push([x + Math.cos(a) * r * (i % 2 === 0 ? 1.28 : 0.96),
                    y + Math.sin(a) * r * (i % 2 === 0 ? 1.28 : 0.96)]);
        }
        fillPoly(ctx, jag, color); strokePoly(ctx, jag, Math.max(0.75, 2 * S), edge);
        strokeArc(ctx, x, y, r * 0.55, rot, rot + 4.2, Math.max(1, 1.5 * S), edge, 0.9, false);
        corePx(ctx, x - r * 0.35, y - r * 0.12, r * 0.2, '#ffffff');
        corePx(ctx, x - r * 0.35, y - r * 0.12, r * 0.09, edge);
        corePx(ctx, x + r * 0.35, y - r * 0.12, r * 0.2, '#ffffff');
        corePx(ctx, x + r * 0.35, y - r * 0.12, r * 0.09, edge);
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
        // R59.21 (N.2 perceived floor): 1.0 → 1.7r — a stardust mote big
        // enough to be a STARBURST, not a glint (the comet's tail trimmed).
        const p = 1 + 0.12 * Math.sin(t * 3); // twinkle
        const pts = starPts(x, y, 5, r * 1.7 * p, r * 0.6 * p, e.angle + t * 0.4);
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
        // R59.21 (N.2 perceived floor): head 0.55 → 1.1r, tail 1.5 → 2.2r and
        // wider (0.55 → 1.1r) — a comet head with a body you can track
        // (the player's own tail was trimmed to pay for it).
        const a = e.angle, hx = x + Math.cos(a) * r * 0.35, hy = y + Math.sin(a) * r * 0.35;
        const pxp = -Math.sin(a), pyp = Math.cos(a);
        fillPoly(ctx, triPts([hx + Math.cos(a) * r * 0.5, hy + Math.sin(a) * r * 0.5],
          [hx - Math.cos(a) * r * 2.2 + pxp * r * 1.1, hy - Math.sin(a) * r * 2.2 + pyp * r * 1.1],
          [hx - Math.cos(a) * r * 2.2 - pxp * r * 1.1, hy - Math.sin(a) * r * 2.2 - pyp * r * 1.1]), color, 0.85);
        const body = discPts(hx, hy, r * 1.1);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.5 * S), edge);
        corePx(ctx, hx + Math.cos(a) * r * 0.5, hy + Math.sin(a) * r * 0.5, r * 0.2 * (0.8 + ready * 0.6), '#ffffff');
        break; }
      // ---- CIRCUIT (the CHIP swarm) ----
      case 'chipS': { // a little chip: rounded square + 4 pins + lit die
        const rot = 0.35 + t * 0.2, p = 1 + 0.06 * Math.sin(t * 8); // clock pulse
        const c = Math.cos(rot), s = Math.sin(rot), half = r * 0.75 * p;
        for (const [lx, ly] of [[0, -(half + r * 0.12)], [0, half + r * 0.12], [-(half + r * 0.12), 0], [half + r * 0.12, 0]])
          fillPoly(ctx, roundedRectPts(x + lx * c - ly * s, y + lx * s + ly * c, r * 0.22, r * 0.34, r * 0.08, rot), edge);
        // R59.21 (N.2 perceived floor, true-min): chip 1.5 → 2.25r — the
        // chip TUMBLES (rot = 0.35 + 0.2t), and a square is narrowest at
        // 45°: the floor holds at the tumble's minimum, not its widest face.
        const body = roundedRectPts(x, y, r * 2.25 * p, r * 2.25 * p, r * 0.3, rot);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.5 * S), edge);
        fillPoly(ctx, roundedRectPts(x, y, r * 1.15 * p, r * 1.15 * p, r * 0.15, rot), light, 0.9);
        corePx(ctx, x - r * 0.3, y - r * 0.3, r * 0.14, '#ffffff');
        break; }
      case 'via': { // a via dart: pad + lead + white tip
        // R59.21 (N.2 perceived floor): the lead thickens 2 → 3.5S, the pad
        // 0.55 → 0.7r, the reach 1.4/1.3 → 1.6/1.5 — a via you can see on
        // the trace, not a smudge of solder.
        const a = e.angle;
        line(ctx, x - Math.cos(a) * r * 1.6, y - Math.sin(a) * r * 1.6,
          x - Math.cos(a) * r * 0.3, y - Math.sin(a) * r * 0.3, Math.max(1, 3.5 * S), color, 0.9);
        const hx = x + Math.cos(a) * r * 0.55, hy = y + Math.sin(a) * r * 0.55;
        const body = discPts(hx, hy, r * 0.7);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.5 * S), edge);
        corePx(ctx, hx, hy, r * 0.26, edge, 0.8); // the pad's dark hole
        corePx(ctx, x + Math.cos(a) * r * 1.5, y + Math.sin(a) * r * 1.5, r * 0.26, '#ffffff');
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
        // R59.21 (N.2 perceived floor): diamond 1.1 → 1.35r, mouth 0.9 →
        // 1.05r — a CAPACITOR on the trace, not a solder blob.
        const a = e.angle;
        const pts = roundedRectPts(x, y, r * 1.35, r * 1.35, r * 0.2, a + Math.PI / 4);
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 2 * S), edge);
        corePx(ctx, x - r * 0.3, y - r * 0.35, r * 0.15, '#ffffff');
        const mx = x + Math.cos(a) * r * 1.05, my = y + Math.sin(a) * r * 1.05;
        corePx(ctx, mx, my, r * 0.34, light);
        corePx(ctx, mx, my, r * 0.2 * (0.8 + ready * 0.6), '#ffffff');
        break; }
      // ---- OCEAN (the SARDINE school) ----
      // b57 (device): the old sardines were ROUND DISCS with a triangle
      // stitched on behind — at phone scale a round thing + a small triangle
      // reads "balloon", not "fish" (player: "looked like I and the enemies
      // were balloons"). A real fish silhouette: pointed snout, wide flank,
      // FORKED tail. The snout tip is the read — roundness is gone.
      case 'sardine': {
        // R59.21 (N.2 perceived floor): the flank fattens 0.5 → 1.0r and the
        // body lengthens — a sardine with a real flank (the fish player
        // trims to pay for it).
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        const P = (lx, ly) => [x + lx * c - ly * s, y + lx * s + ly * c];
        // R59.21 (fresh-eyes fix, same bug as the fish player): the local
        // offset is scaled INSIDE P — the old ×r-on-absolute-coords drew the
        // sardine's body off screen in-game (only the eye + halo reached it).
        const body = [[1.2, 0], [0.3, -1.0], [-0.4, -0.68], [-1.4, -0.85],
          [-0.68, -0.12], [-1.4, 0.85], [-0.4, 0.68], [0.3, 1.0]].map(([lx, ly]) => P(lx * r, ly * r));
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.3 * S), edge);
        corePx(ctx, x + c * r * 0.5, y + s * r * 0.5, r * 0.15, '#ffffff'); // the eye
        break; }
      case 'sardineDart': { // a slim fast fish — the dart reads by its long snout
        // R59.21 (N.2 perceived floor): the flanks fatten 0.34/0.22/0.42 →
        // 0.62/0.42/0.74 — a sardine dart with a flank (the fish player
        // trims to pay for it).
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        const P = (lx, ly) => [x + lx * c - ly * s, y + lx * s + ly * c];
        // R59.21 (fresh-eyes fix, same bug as the fish player): local
        // offsets scaled inside P, not the absolute coords afterwards.
        const body = [[1.45, 0], [0.35, -0.8], [-0.5, -0.52], [-1.6, -0.88],
          [-0.8, -0.12], [-1.6, 0.88], [-0.5, 0.52], [0.35, 0.8]].map(([lx, ly]) => P(lx * r, ly * r));
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.2 * S), edge);
        corePx(ctx, x + c * r * 0.6, y + s * r * 0.6, r * 0.14, '#ffffff');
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
        // R59.21 (N.2 perceived floor): body 0.6 → 1.0r, head 0.28 → 0.38r —
        // an aphid you can see in the meadow, not a pollen speck.
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        for (const off of [-1, 1])
          line(ctx, x - c * r * 0.2, y - s * r * 0.2, x - c * r * 0.2 - s * off * r * 0.62, y - s * r * 0.2 + c * off * r * 0.62, Math.max(0.6, 1 * S), edge, 0.7);
        const body = discPts(x - c * r * 0.15, y - s * r * 0.15, r * 1.0);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.2 * S), edge);
        corePx(ctx, x + c * r * 0.45, y + s * r * 0.45, r * 0.38, color);
        strokePoly(ctx, discPts(x + c * r * 0.45, y + s * r * 0.45, r * 0.38), Math.max(0.6, 1 * S), edge, 0.8);
        corePx(ctx, x + c * r * 0.5, y + s * r * 0.5, r * 0.1, '#ffffff');
        break; }
      case 'mite': { // a smaller, faster bug
        // R59.21 (N.2 perceived floor): body 0.5 → 0.75r, tail 0.9 → 1.1
        // and wider (0.4 → 0.55) — a mite with a body, not a smudge.
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        const body = discPts(x, y, r * 0.75);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.1 * S), edge);
        fillPoly(ctx, triPts([x + c * r * 1.1, y + s * r * 1.1],
          [x - c * r * 0.5 - s * r * 0.55, y - s * r * 0.5 + c * r * 0.55],
          [x - c * r * 0.5 + s * r * 0.55, y - s * r * 0.5 - c * r * 0.55]), color, 0.8);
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
        // b59.23 AC fold: the head core carries the LUNGE tell (it never
        // wired `ready` — in three skins the pounce had zero pre-attack
        // cue). Same read as the other 13: grows as the windup closes.
        corePx(ctx, x + c * r * 0.5, y + s * r * 0.5, r * 0.2 * (0.8 + ready * 0.6), '#ffffff');
        break; }
      // ---- MYTH (the SHADOW harpies) ----
      case 'shadow': { // R58.9 AC rework #5: the small shadow DISC read as a
        // blue blob — it gets the golem treatment the marble cube already
        // had: a CHIPPED STONE body (irregular chipped pentagon) with an
        // EYE (the "alive" cue), the wisp tail kept as a low-alpha trail.
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        fillPoly(ctx, triPts([x - c * r * 1.3, y - s * r * 1.3],
          [x - c * r * 0.2 - s * r * 0.6, y - s * r * 0.2 + c * r * 0.6],
          [x - c * r * 0.2 + s * r * 0.6, y - s * r * 0.2 - c * r * 0.6]), color, 0.4);
        const pts = [];
        for (let i = 0; i < 5; i++) {
          const aa = a + i * TAU / 5;
          pts.push([x + Math.cos(aa) * r * (0.72 + 0.3 * Math.abs(Math.sin(i * 2.7 + 1.3))),
                    y + Math.sin(aa) * r * (0.72 + 0.3 * Math.abs(Math.sin(i * 2.7 + 1.3)))]);
        }
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.4 * S), edge, 0.9);
        corePx(ctx, x + c * r * 0.26, y + s * r * 0.26, r * 0.18, '#ffffff');
        corePx(ctx, x + c * r * 0.26, y + s * r * 0.26, r * 0.08, mixHex(color, '#000000', 0.55));
        break; }
      case 'harpy': { // R58.9: the winged shadow's round body was the second
        // blob — now a CHIPPED STONE with an eye under the flapping wings
        // (the wings are the referent; the body says stone).
        const a = e.angle, c = Math.cos(a), s = Math.sin(a), flap = 0.5 + 0.5 * Math.sin(t * 9);
        for (const off of [-1, 1]) {
          const wx = x - s * off * r * 0.4, wy = y + c * off * r * 0.4;
          fillPoly(ctx, triPts([wx, wy],
            [wx - c * r * 0.9 - s * off * r * (0.5 + flap * 0.5), wy - s * r * 0.9 + c * off * r * (0.5 + flap * 0.5)],
            [wx - c * r * 0.4 + s * off * r * 0.3, wy - s * r * 0.4 - c * off * r * 0.3]), color, 0.8);
        }
        const pts = [];
        for (let i = 0; i < 5; i++) {
          const aa = a + i * TAU / 5;
          pts.push([x + Math.cos(aa) * r * (0.66 + 0.26 * Math.abs(Math.sin(i * 2.4 + 0.7))),
                    y + Math.sin(aa) * r * (0.66 + 0.26 * Math.abs(Math.sin(i * 2.4 + 0.7)))]);
        }
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.3 * S), edge, 0.9);
        corePx(ctx, x + c * r * 0.28, y + s * r * 0.28, r * 0.16, '#ffffff');
        corePx(ctx, x + c * r * 0.28, y + s * r * 0.28, r * 0.07, mixHex(color, '#000000', 0.55));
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
      case 'trident': { // R58.9 AC rework #5: the thin shaft + prongs read as
        // "a bare line" — the line keeps its velocity but says what it is:
        // a MARBLE SPEAR with a solid stone head, a thicker shaft, and
        // fletch ticks at the tail.
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        const tip = [x + c * r * 1.5, y + s * r * 1.5];
        const hb = [x + c * r * 0.35, y + s * r * 0.35];
        const tail = [x - c * r * 1.2, y - s * r * 1.2];
        line(ctx, tail[0], tail[1], hb[0], hb[1], Math.max(1.2, 2.6 * S), color, 0.95);
        // b59.23 AC fold: the stone HEAD swells with `ready` — the lunge
        // tell this skin was missing (the spear head is its lead point).
        const hw = r * 0.42 * (0.8 + ready * 0.6);
        const head = triPts(tip, [hb[0] - s * hw, hb[1] + c * hw], [hb[0] + s * hw, hb[1] - c * hw]);
        fillPoly(ctx, head, light, 0.95);
        strokePoly(ctx, head, Math.max(0.75, 1.2 * S), edge, 0.9);
        for (const off of [-1, 1]) { // the fletch
          line(ctx, tail[0], tail[1], tail[0] - c * r * 0.4 - s * off * r * 0.35,
            tail[1] - s * r * 0.4 + c * off * r * 0.35, Math.max(0.7, 1.2 * S), color, 0.8);
        }
        break; }
      // ---- PANTRY (the CRUMB swarm) ----
      case 'crumb': { // a food crumb: a small irregular chunk
        // R59.21 (N.2 perceived floor): 1.2×0.9 → 2.5×1.8r — a COOKIE CHUNK
        // (the pantry's larder scale; the ant player trims to pay for it).
        const rot = e.angle + 0.3 * Math.sin(t * 1.5);
        const pts = roundedRectPts(x, y, r * 2.5, r * 1.8, r * 0.4, rot);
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
      // ---- NUMBERS (chalk glyphs on the blackboard: flat strokes, no fill) ----
      // b50 player fold ("the enemies seemed too small to see and notice
      // the difference between them and the pick-ups"): thin 2.2S strokes
      // on an open ring read as "a small chalk mark", the same weight as
      // the chalk-stick pickup. FAT chalk (3.4S) + bigger geometry (draw
      // only — hitboxes untouched) + the cooler/warmer skin split below
      // make threat and want different things, not different tints of the
      // same mark.
      case 'digit': { // a chalk zero: a closed ring + a slash through it (the math Ø)
        // b50 AC/FE fold: the open ring + inner tick + facing dot read as
        // "a C with a dot" / "a ring with a dot" — the exact shape language
        // the game reserves for beacons and pickups (the player's own
        // confusion, in one glyph). A SLASHED ZERO is a digit by shape, not
        // by context: closed ring + one diagonal stroke, anchor at the tip.
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        strokeArc(ctx, x, y, r * 0.9, a, a + TAU, Math.max(1, 3.4 * S), color, 0.95, false);
        const P = (lx, ly) => [x + lx * c * r - ly * s * r, y + lx * s * r + ly * c * r];
        const [sx0, sy0] = P(-0.45, -0.85), [sx1, sy1] = P(0.45, 0.85);
        line(ctx, sx0, sy0, sx1, sy1, Math.max(1, 2.8 * S), color, 0.95);
        corePx(ctx, sx1, sy1, r * 0.16, '#ffffff');
        break; }
      case 'digitDart': { // a chalk cross (×): two strokes, facing its heading
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        line(ctx, x - c * r * 1.0 - s * r * 1.0, y - s * r * 1.0 + c * r * 1.0,
          x + c * r * 1.0 + s * r * 1.0, y + s * r * 1.0 - c * r * 1.0, Math.max(1, 3.4 * S), color, 0.95);
        line(ctx, x - c * r * 1.0 + s * r * 1.0, y - s * r * 1.0 - c * r * 1.0,
          x + c * r * 1.0 - s * r * 1.0, y + s * r * 1.0 + c * r * 1.0, Math.max(1, 3.4 * S), color, 0.95);
        corePx(ctx, x + c * r * 0.9, y + s * r * 0.9, r * 0.16, '#ffffff');
        break; }
      case 'piSym': { // a pi (π): a bar + two legs, tilted with its heading
        const a = e.angle + Math.sin(t * 1.2) * 0.15;
        const c = Math.cos(a), s = Math.sin(a);
        const P = (lx, ly) => [x + lx * c - ly * s, y + lx * s + ly * c];
        const [x0, y0] = P(-r * 0.8, -r * 0.55), [x1, y1] = P(r * 0.8, -r * 0.55);
        line(ctx, x0, y0, x1, y1, Math.max(1, 3.4 * S), color, 0.95);
        // b50 AC fold ("a blocky F with a foot"): the legs left the bar at
        // ±0.4 (mid-span) and flared unevenly, so bar + one leg read as an F
        // with a stray foot. Both legs now leave near the bar's ENDS and run
        // down at matching length/flare — a π, not an F.
        const [lx0, ly0] = P(-r * 0.66, -r * 0.55), [lx1, ly1] = P(-r * 0.78, r * 0.62);
        line(ctx, lx0, ly0, lx1, ly1, Math.max(1, 3 * S), color, 0.9);
        const [rx0, ry0] = P(r * 0.66, -r * 0.55), [rx1, ry1] = P(r * 0.78, r * 0.62);
        line(ctx, rx0, ry0, rx1, ry1, Math.max(1, 3 * S), color, 0.9);
        corePx(ctx, x + c * r * 0.5, y + s * r * 0.5, r * 0.16, '#ffffff');
        break; }
      case 'percentSym': { // a percent (%): a slash + two small rings, mouth on the front
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        line(ctx, x - c * r * 1.0, y - s * r * 1.0, x + c * r * 1.0, y + s * r * 1.0, Math.max(0.9, 2.8 * S), color, 0.9);
        for (const off of [-1, 1]) {
          const rx = x + c * off * r * 0.6 + s * off * r * 0.5;
          const ry = y + s * off * r * 0.6 - c * off * r * 0.5;
          strokeArc(ctx, rx, ry, r * 0.42, 0, TAU, Math.max(0.9, 2.4 * S), color, 0.9, false);
        }
        corePx(ctx, x + c * r * 0.6 + s * r * 0.5, y + s * r * 0.6 - c * r * 0.5, r * 0.16 * (0.8 + ready * 0.6), '#ffffff');
        break; }
      // ---- DESERT (the peppergrass beetles: dark solids on bright sand) ----
      case 'pepperBeetle': { // a small dark beetle: shell + head + 4 legs
        // R59.21 (device: "a tiny dot, <5% of the player's body" — the Dune
        // Sea's beetles): shell 0.65 → 1.3r, head 0.3 → 0.5r, legs
        // 0.95 → 1.45r. A BEETLE on the dune, not a speck of pepper.
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        for (const off of [-1, 1])
          for (const k of [0.25, -0.25])
            line(ctx, x + c * k * r * 0.6 - s * off * r * 0.45, y + s * k * r * 0.6 + c * off * r * 0.45,
              x + c * k * r * 0.6 - s * off * r * 1.45, y + s * k * r * 0.6 + c * off * r * 1.45, Math.max(0.6, 1 * S), edge, 0.8);
        const shell = discPts(x - c * r * 0.25, y - s * r * 0.25, r * 1.3);
        // R59.21 AC directive (fresh-eyes: "the grid's lowest-contrast
        // actors — dark brown on mid-tan"): the shell wears a PALE SAND RIM
        // — the world's bright side against the dark body. The silhouette
        // keeps the threat channel (a dark mass) but gains the value step
        // off the dune that the bare dark edge never had.
        fillPoly(ctx, shell, color); strokePoly(ctx, shell, Math.max(0.75, 1.6 * S), '#ecd9a4');
        corePx(ctx, x + c * r * 0.85, y + s * r * 0.85, r * 0.5, color);
        corePx(ctx, x + c * r * 1.0, y + s * r * 1.0, r * 0.14, '#ffffff');
        break; }
      case 'desertAnt': { // a 3-segment ant: 6 legs + antennae
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        for (const off of [-1, 1])
          for (let k = 0; k < 3; k++)
            line(ctx, x - c * (k - 1) * r * 0.55 - s * off * r * 0.3, y - s * (k - 1) * r * 0.55 + c * off * r * 0.3,
              x - c * (k - 1) * r * 0.55 - s * off * r * 1.2, y - s * (k - 1) * r * 0.55 + c * off * r * 1.2, Math.max(0.5, 0.9 * S), edge, 0.7);
        for (const off of [-1, 1])
          line(ctx, x + c * r * 0.8, y + s * r * 0.8, x + c * r * 1.5 - s * off * r * 0.4, y + s * r * 1.5 + c * off * r * 0.4, Math.max(0.5, 0.8 * S), edge, 0.8);
        for (let k = 2; k >= 0; k--) {
          // R59.21: the segments grow 0.35/0.4/0.55 → 0.5/0.55/0.78r — a
          // Dune Sea ant with legs you can track.
          const seg = discPts(x - c * k * r * 0.6, y - s * k * r * 0.6, r * (k === 0 ? 0.5 : k === 1 ? 0.55 : 0.78));
          // R59.21 AC directive: same pale-sand rim as the beetle — the ant
          // was the second of the grid's lowest-contrast actors.
          fillPoly(ctx, seg, k === 0 ? light : color); strokePoly(ctx, seg, Math.max(0.6, 1.4 * S), '#ecd9a4');
        }
        corePx(ctx, x + c * r * 0.15, y + s * r * 0.15, r * 0.1, '#ffffff');
        break; }
      case 'tickBug': { // a fat tick: a plump body + 8 legs
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        for (let i = 0; i < 4; i++)
          for (const off of [-1, 1]) {
            const k = (i - 1.5) * 0.45;
            line(ctx, x - c * k * r * 0.5 - s * off * r * 0.55, y - s * k * r * 0.5 + c * off * r * 0.55,
              x - c * k * r * 0.5 - s * off * r * 1.05, y - s * k * r * 0.5 + c * off * r * 1.05, Math.max(0.6, 1 * S), edge, 0.75);
          }
        const body = discPts(x, y, r * 0.85);
        fillPoly(ctx, body, color);
        fillPoly(ctx, semiDiscPts(x, y, r * 0.85), mixHex(color, '#000000', 0.4), 0.3);
        strokePoly(ctx, body, Math.max(0.75, 1.5 * S), edge);
        corePx(ctx, x + c * r * 0.4, y + s * r * 0.4, r * 0.2 * (0.8 + ready * 0.6), '#ffffff');
        break; }
      case 'thornBug': { // a thorn beetle: a round body + 6 spikes + a stinger
        // R59.21 (device: "a tiny dot, <5% of the player's body" — the Dune
        // Sea's beetles): body 0.75 → 1.1r, spikes 1.05 → 1.5r, stinger
        // 1.5 → 1.85r. The thorn beetle is a BEETLE now.
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        for (let i = 0; i < 6; i++) {
          const ang = i * TAU / 6 + t * 0.3;
          line(ctx, x + Math.cos(ang) * r * 0.85, y + Math.sin(ang) * r * 0.85,
            x + Math.cos(ang) * r * 1.5, y + Math.sin(ang) * r * 1.5, Math.max(0.7, 1.1 * S), edge, 0.9);
        }
        fillPoly(ctx, triPts([x - c * r * 1.25, y - s * r * 1.25],
          [x - c * r * 1.85 - s * r * 0.22, y - s * r * 1.85 + c * r * 0.22],
          [x - c * r * 1.85 + s * r * 0.22, y - s * r * 1.85 - c * r * 0.22]), edge, 0.9);
        const body = discPts(x, y, r * 1.1);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.3 * S), edge);
        corePx(ctx, x + c * r * 0.4, y + s * r * 0.4, r * 0.18 * (0.8 + ready * 0.6), '#ffffff');
        break; }
      // ---- MICROBE (the bacteria: soft solid cells on agar) ----
      case 'bacillus': { // a rod (bacillus): a capsule along its heading
        // R59.21 (N.2 perceived floor): 1.9×0.95 → 2.4×1.6r — a CELL on the
        // agar, not an ink speck.
        const body = roundedRectPts(x, y, r * 2.4, r * 1.6, r * 0.75, e.angle);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.3 * S), edge);
        corePx(ctx, x + Math.cos(e.angle) * r * 0.5, y + Math.sin(e.angle) * r * 0.5, r * 0.14, '#ffffff');
        break; }
      case 'rodDart': { // a slim fast rod
        // R59.21 (N.2 perceived floor): girth 0.6 → 0.9r — a rod you can
        // track on the agar, not an ink speck.
        const body = roundedRectPts(x, y, r * 2.6, r * 0.9, r * 0.4, e.angle);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.1 * S), edge);
        corePx(ctx, x + Math.cos(e.angle) * r * 1.1, y + Math.sin(e.angle) * r * 1.1, r * 0.12, '#ffffff');
        break; }
      case 'coccus': { // a coccus cluster: 4 overlapping cocci
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        for (const [ox, oy] of [[0.4, 0], [-0.3, 0.4], [-0.3, -0.4], [0.1, 0.6]]) {
          const cell = discPts(x + ox * c * r - oy * s * r, y + ox * s * r + oy * c * r, r * 0.5);
          fillPoly(ctx, cell, color); strokePoly(ctx, cell, Math.max(0.6, 1.1 * S), edge);
        }
        corePx(ctx, x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5, r * 0.12, '#ffffff');
        break; }
      case 'vibrio': { // a vibrio: a curved comma, the tail whips
        const a = e.angle, tail = Math.sin(t * 5) * 0.35;
        // R59.21 (true-min probe): the comma's ink fattens 2.4 → 2.8S — a
        // cell you can track at the whip's minimum, not at its mid-swing.
        strokeArc(ctx, x - Math.cos(a) * r * 0.3, y - Math.sin(a) * r * 0.3, r * 0.9,
          a + Math.PI - 1.6 + tail, a + Math.PI + 0.9 + tail, Math.max(1.2, 2.8 * S), color, 0.95, false);
        corePx(ctx, x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, r * 0.18 * (0.8 + ready * 0.6), '#ffffff');
        break; }
      // ---- SPACE (the asteroid belt: tumbling faceted rock) ----
      case 'asteroid': { // a faceted rock, slowly tumbling
        const rot = e.angle + t * 0.5;
        const RAD = [1.0, 0.72, 0.9, 0.68, 0.95, 0.8, 1.05];
        const pts = RAD.map((rr, i) => [x + Math.cos(rot + i * TAU / 6) * r * rr, y + Math.sin(rot + i * TAU / 6) * r * rr]);
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.3 * S), edge);
        corePx(ctx, x + Math.cos(rot + 2) * r * 0.3, y + Math.sin(rot + 2) * r * 0.3, r * 0.16, edge, 0.8);
        corePx(ctx, x + Math.cos(rot + 4) * r * 0.45, y + Math.sin(rot + 4) * r * 0.45, r * 0.1, edge, 0.7);
        corePx(ctx, x + Math.cos(rot) * r * 0.35, y + Math.sin(rot) * r * 0.35, r * 0.1, '#ffffff');
        break; }
      case 'asteroidDart': { // a slim tumbling shard
        const rot = e.angle + t * 1.4;
        const RAD = [1.7, 0.45, 1.1, 0.4];
        const pts = RAD.map((rr, i) => [x + Math.cos(rot + i * TAU / 4) * r * rr, y + Math.sin(rot + i * TAU / 4) * r * rr]);
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.1 * S), edge);
        corePx(ctx, x + Math.cos(rot) * r * 0.9, y + Math.sin(rot) * r * 0.9, r * 0.1, '#ffffff');
        break; }
      case 'boulder': { // a big boulder: 8-vertex rock + craters + a lit core
        const rot = e.angle + t * 0.3;
        const RAD = [1.25, 1.05, 1.3, 1.0, 1.28, 1.08, 1.3, 1.02];
        const pts = RAD.map((rr, i) => [x + Math.cos(rot + i * TAU / 8) * r * rr, y + Math.sin(rot + i * TAU / 8) * r * rr]);
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.9, 1.6 * S), edge);
        corePx(ctx, x + Math.cos(rot + 1.5) * r * 0.45, y + Math.sin(rot + 1.5) * r * 0.45, r * 0.2, edge, 0.8);
        corePx(ctx, x + Math.cos(rot + 4) * r * 0.55, y + Math.sin(rot + 4) * r * 0.55, r * 0.15, edge, 0.7);
        corePx(ctx, x + Math.cos(rot + 5.5) * r * 0.35, y + Math.sin(rot + 5.5) * r * 0.35, r * 0.12, '#ffffff');
        break; }
      case 'meteor': { // a rock on fire: a faceted body + a hot streaking tail
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        const hot = 0.6 + 0.4 * Math.sin(t * 6);
        line(ctx, x - c * r * 0.5, y - s * r * 0.5, x - c * r * 2.6, y - s * r * 2.6,
          Math.max(1, 2.5 * S), mixHex(color, '#ff8844', 0.6), 0.5 * hot, true);
        const rot = a + t * 0.6;
        const RAD = [1.0, 0.75, 0.9, 0.7, 1.0, 0.8];
        const pts = RAD.map((rr, i) => [x + Math.cos(rot + i * TAU / 6) * r * rr * 0.9, y + Math.sin(rot + i * TAU / 6) * r * rr * 0.9]);
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.3 * S), edge);
        corePx(ctx, x + c * r * 0.4, y + s * r * 0.4, r * 0.18 * (0.8 + ready * 0.6) * (0.7 + 0.3 * hot), '#ffffff');
        break; }
      // ---- b45 — the final four swarms (the R42 form directive: the swarm
      // IS the weather / the insects / the prisms / the hardware) ----
      // STORM — the rain itself is the swarm (the triad says rain)
      case 'raindrop': { // a teardrop, swaying slightly
        // R59.21 (N.2 perceived floor): the drop widens (0.6 → 0.8r,
        // body 0.72 → 0.95r) — weather with mass (the streaks stay streaks).
        const swy = Math.sin(t * 3 + r) * r * 0.15;
        fillPoly(ctx, triPts([x + swy, y - r * 1.5], [x + swy - r * 0.8, y + r * 0.1], [x + swy + r * 0.8, y + r * 0.1]), color, 0.9);
        const body = discPts(x + swy, y + r * 0.15, r * 0.95);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.2 * S), edge, 0.9);
        corePx(ctx, x + swy - r * 0.2, y - r * 0.05, r * 0.16, light, 0.8);
        break; }
      case 'rainStreak': { // a thin slanted streak — the fastest drop
        const a = e.angle;
        line(ctx, x - Math.cos(a) * r * 1.6, y - Math.sin(a) * r * 1.6,
          x + Math.cos(a) * r * 1.2, y + Math.sin(a) * r * 1.2, Math.max(1, 2.2 * S), color, 0.95);
        corePx(ctx, x + Math.cos(a) * r * 1.2, y + Math.sin(a) * r * 1.2, r * 0.3, light, 0.9);
        break; }
      case 'rainBlob': { // a fat round drop, slow and heavy
        const body = discPts(x, y, r * 1.15);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.3 * S), edge, 0.9);
        corePx(ctx, x - r * 0.3, y - r * 0.35, r * 0.28, light, 0.8);
        break; }
      case 'hail': { // a HAILSTONE (b49): a chunky FACETED ice chunk — the husk is no longer a 3rd rain-drop
        const rot = e.angle + Math.sin(t * 1.2 + r) * 0.15;
        const pts = [0, 1, 2, 3, 4, 5].map(k => {
          const rr = r * (0.9 + 0.28 * Math.sin(k * 2.4 + r));
          return [x + Math.cos(rot + k * TAU / 6) * rr, y + Math.sin(rot + k * TAU / 6) * rr];
        });
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.3 * S), edge, 0.9);
        fillPoly(ctx, [[x + Math.cos(rot) * r * 0.8, y + Math.sin(rot) * r * 0.8],
          [x + Math.cos(rot + 1.0) * r * 0.7, y + Math.sin(rot + 1.0) * r * 0.7],
          [x + Math.cos(rot + 2.0) * r * 0.7, y + Math.sin(rot + 2.0) * r * 0.7]],
          mixHex(color, '#ffffff', 0.4), 0.85);
        corePx(ctx, x - r * 0.25, y - r * 0.3, r * 0.2, light, 0.8);
        break; }
      case 'cloudSpit': { // a small puffy cumulus with a down-spout + bright mouth
        for (const [ox, oy, rr] of [[-0.5, -0.2, 0.55], [0.15, -0.45, 0.6], [0.6, -0.15, 0.5], [0, 0.05, 0.62]])
          fillPoly(ctx, discPts(x + ox * r, y + oy * r, r * rr), color);
        fillPoly(ctx, [[x - r * 0.45, y + r * 0.25], [x - r * 0.12, y + r * 1.15], [x + r * 0.12, y + r * 1.15], [x + r * 0.45, y + r * 0.25]],
          mixHex(color, '#ffffff', 0.25), 0.9);
        strokePoly(ctx, discPts(x, y - r * 0.2, r * 0.7), Math.max(0.75, 1.2 * S), edge, 0.6);
        corePx(ctx, x, y + r * 0.35, r * 0.2 * (0.7 + ready * 0.6), light, 0.95); // the mouth (brightens as it charges)
        break; }
      // SWAMP — midges: solid dark insects, warm amber-brown
      case 'midge': { // a tiny dark fly, wings as two flickering half-arcs (b49: bolder body + a head glint)
        // R59.21 (N.2 perceived floor): body 0.72 → 1.05r, wings 0.95 →
        // 1.35r — a midge you can see over the bog, not a speck of soot.
        const flap = 0.3 * Math.sin(t * 24 + r * 3);
        for (const off of [-1, 1]) {
          ctx.strokeStyle = withAlpha(light, 0.75);
          ctx.lineWidth = Math.max(0.7, 1.1 * S);
          ctx.beginPath();
          ctx.arc(x, y - r * 0.1, r * (1.35 + flap * 0.4), off > 0 ? -0.4 - flap : Math.PI + 0.4 + flap, off > 0 ? 1.1 - flap : Math.PI + 1.1 + flap);
          ctx.stroke();
        }
        fillPoly(ctx, discPts(x, y, r * 1.05), color);
        corePx(ctx, x + r * 0.3, y - r * 0.2, r * 0.16, light, 0.8); // the head glint
        break; }
      case 'mosquito': { // R59.5: the dart ink floor (above) now supplies the
        // FILLED body capsule; the mosquito keeps its signature on top: the
        // long proboscis off the nose, the flickering wing lines, the head
        // dot. (Before: three ~1-2px strokes + a 0.2r dot — a decent radius,
        // effectively very few pixels: the bog's "couldn't see the flier".)
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        line(ctx, x + c * r * 1.5, y + s * r * 1.5, x + c * r * 2.6, y + s * r * 2.6, Math.max(0.8, 1.3 * S), color, 0.9); // the proboscis
        for (const off of [-1, 1])
          line(ctx, x, y, x - s * off * r * 1.3, y + c * off * r * 1.3 - c * r * 0.3, Math.max(0.6, 1.0 * S), light, 0.75);
        corePx(ctx, x + c * r * 1.3, y + s * r * 1.3, r * 0.22, light, 0.85); // the head
        break; }
      case 'gnat': { // a fat round gnat (b49: bolder + a dark head)
        const body = discPts(x, y, r * 1.25);
        fillPoly(ctx, body, color); strokePoly(ctx, body, Math.max(0.75, 1.3 * S), edge, 0.9);
        corePx(ctx, x + r * 0.55, y - r * 0.35, r * 0.3, mixHex(color, '#000000', 0.4), 0.9); // the dark head
        corePx(ctx, x - r * 0.3, y - r * 0.3, r * 0.18, light, 0.7);
        break; }
      case 'sporeMoth': { // a small moth: two wing lobes + a bright spore dot (b49: bolder wings)
        // R59.21 (true-min probe): wing lobe 0.72 → 0.82r, reach 0.85 →
        // 0.9r — the floor holds when the wings are at FLAP MINIMUM (0.65),
        // not mid-flap.
        const flap = 0.85 + 0.2 * Math.sin(t * 9 + r);
        for (const off of [-1, 1]) {
          ctx.save(); ctx.translate(x, y); ctx.rotate(e.angle + off * (1.0 - flap * 0.25));
          fillPoly(ctx, discPts(r * 0.9, 0, r * 0.82 * flap), color, 0.95);
          ctx.restore();
        }
        fillPoly(ctx, discPts(x, y, r * 0.56), mixHex(color, '#000000', 0.2), 0.95);
        corePx(ctx, x, y, r * 0.26 * (0.7 + ready * 0.5), light, 0.95); // the spore dust
        break; }
      // CRYSTAL — prism motes: faceted polygons, angular, zero blobs
      case 'prism': { // a small triangle crystal with one bright facet
        // R59.21 (N.2 perceived floor): vertices 1.0 → 1.35r — a PRISM you
        // can pick out of the geode field, not a glint.
        const rot = e.angle + Math.sin(t * 1.5 + r) * 0.2;
        const pts = [0, 1, 2].map(k => [x + Math.cos(rot + k * TAU / 3) * r * 1.35, y + Math.sin(rot + k * TAU / 3) * r * 1.35]);
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.2 * S), edge, 0.9);
        fillPoly(ctx, [[x + Math.cos(rot) * r * 1.15, y + Math.sin(rot) * r * 1.15],
          [x + Math.cos(rot + TAU / 3) * r * 0.65, y + Math.sin(rot + TAU / 3) * r * 0.65], [x, y]], light, 0.7);
        break; }
      case 'shardDart': { // a thin needle kite, fast
        // R59.21 (N.2 perceived floor): half-chord 0.35 → 0.55r, tip
        // 1.7 → 2.1r — a shard with a facet, not a hairline.
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        const pts = [[x + c * r * 2.1, y + s * r * 2.1], [x - s * r * 0.55, y + c * r * 0.55],
          [x - c * r * 1.15, y - s * r * 1.15], [x + s * r * 0.55, y - c * r * 0.55]];
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.1 * S), edge, 0.9);
        corePx(ctx, x + c * r * 1.3, y + s * r * 1.3, r * 0.14, light, 0.9);
        break; }
      case 'geodeChunk': { // a 2-3 spike cluster
        for (const [ox, oy, aa, L] of [[0, 0, 0, 1.1], [0.55, 0.25, 0.9, 0.85], [-0.5, 0.35, -0.8, 0.75]]) {
          const a2 = e.angle + aa;
          const bx = x + ox * r, by = y + oy * r;
          const tx = bx + Math.cos(a2) * r * L * 1.4, ty = by + Math.sin(a2) * r * L * 1.4;
          const px = -Math.sin(a2) * r * 0.3, py = Math.cos(a2) * r * 0.3;
          fillPoly(ctx, [[tx, ty], [bx - px, by - py], [bx + px, by + py]], color);
        }
        strokePoly(ctx, discPts(x, y, r * 0.75), Math.max(0.75, 1.2 * S), edge, 0.8);
        corePx(ctx, x, y, r * 0.2, light, 0.8);
        break; }
      case 'crystalSpit': { // a small crystal with a glowing tip
        // R59.21 (N.2 perceived floor): tip 1.5 → 1.75r, base 0.6 → 0.75r —
        // a CRYSTAL SHOT with a body, not a glint.
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        const pts = [[x + c * r * 1.75, y + s * r * 1.75],
          [x - c * r * 0.5 - s * r * 0.75, y - s * r * 0.5 + c * r * 0.75],
          [x - c * r * 0.5 + s * r * 0.75, y - s * r * 0.5 - c * r * 0.75]];
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.1 * S), edge, 0.9);
        corePx(ctx, x + c * r * 1.75, y + s * r * 1.75, r * 0.28 * (0.7 + ready * 0.6), light, 0.95); // the glowing tip
        break; }
      // MECHA — nuts & bolts: small hardware, WARM BRASS on warm dark metal.
      // R46 AC fold: the cast collapsed to "nuts ×3" at roster scale — each
      // kind now carries an eye dot that survives the scale (the machines
      // are looking at you) and a distinct silhouette.
      case 'boltNut': { // a hex nut, an eye turned toward you
        const rot = e.angle + t * 0.4;
        const c = Math.cos(e.angle), s = Math.sin(e.angle);
        const pts = [0, 1, 2, 3, 4, 5].map(k => [x + Math.cos(rot + k * TAU / 6) * r, y + Math.sin(rot + k * TAU / 6) * r]);
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.2 * S), edge, 0.9);
        fillPoly(ctx, discPts(x, y, r * 0.45), mixHex(color, '#000000', 0.55), 0.95); // the hole
        corePx(ctx, x + c * r * 0.62, y + s * r * 0.62, r * 0.2, '#fff4d8', 0.95); // the eye
        break; }
      case 'screw': { // a SCREW: a round head, a LIGHT slot, a threaded shank
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        const hx = x - c * r * 0.4, hy = y - s * r * 0.4;
        const tx = x - c * r * 1.7, ty = y - s * r * 1.7;
        // R46 AC fold (round 2): the near-black slot read as a SECOND HUB
        // HOLE at roster scale — indistinguishable from the nut and the
        // gear-chunk, and the object itself was unfindable ("a tiny gold
        // dash"). Shape is what reads at this scale: head + a shank that
        // sticks out with THREAD TICKS, and the slot cut LIGHTER than the
        // metal (a highlight line, not a dark smudge) — with the eye in
        // it, the head stages as the classic plus-on-a-circle screw glyph.
        line(ctx, hx, hy, tx, ty, Math.max(0.9, 2 * S), mixHex(color, '#000000', 0.15), 0.9); // the shank
        for (let k = 1; k <= 3; k++) { // the threads
          const f = 0.3 + k * 0.22;
          const px = hx + (tx - hx) * f, py = hy + (ty - hy) * f;
          line(ctx, px - s * r * 0.22, py + c * r * 0.22, px + s * r * 0.22, py - c * r * 0.22, Math.max(0.6, 0.9 * S), mixHex(color, '#000000', 0.35), 0.85);
        }
        const cxh = x + c * r * 0.3, cyh = y + s * r * 0.3;
        fillPoly(ctx, discPts(cxh, cyh, r * 0.75), color);
        strokePoly(ctx, discPts(cxh, cyh, r * 0.75), Math.max(0.75, 1.1 * S), edge, 0.9);
        line(ctx, cxh - s * r * 0.5, cyh + c * r * 0.5, cxh + s * r * 0.5, cyh - c * r * 0.5, Math.max(0.9, 1.8 * S), mixHex(color, '#ffffff', 0.55), 0.95); // the light slot
        corePx(ctx, cxh, cyh, r * 0.14, '#fff4d8', 0.9); // the eye (in the slot)
        break; }
      case 'gearChunk': { // a BROKEN gear — a real silhouette, not a disc with whiskers
        const rot = e.angle + t * 0.5, R = r * 0.72, N = 8;
        ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
        // 8 trapezoid teeth as one toothed polygon (reads at any scale).
        // R46 AC fold: the chunk was a COMPLETE 8-tooth brass gear — the
        // player's GEARBOT is a 10-tooth brass gear with an eye, so player
        // and enemy staged as the same object. One tooth sheared off (a
        // flat gap at the root radius) + a BIG hub hole: a broken gear
        // can never read as the player's working one.
        const pts = [];
        for (let k = 0; k < N; k++) {
          const a0 = (k / N) * TAU, a1 = ((k + 0.5) / N) * TAU, a2 = ((k + 1) / N) * TAU;
          if (k === 2) { // the sheared segment
            pts.push([Math.cos(a0 + 0.05) * R, Math.sin(a0 + 0.05) * R],
              [Math.cos(a2 - 0.05) * R, Math.sin(a2 - 0.05) * R]);
            continue;
          }
          const at = a0 + 0.09, bt = a0 + 0.22;
          pts.push([Math.cos(at) * R * 1.35, Math.sin(at) * R * 1.35],
            [Math.cos(bt) * R * 1.35, Math.sin(bt) * R * 1.35],
            [Math.cos(a1) * R, Math.sin(a1) * R],
            [Math.cos(a2 - 0.02) * R, Math.sin(a2 - 0.02) * R]);
        }
        fillPoly(ctx, pts, color);
        strokePoly(ctx, pts, Math.max(0.75, 1.1 * S), edge, 0.9);
        fillPoly(ctx, discPts(0, 0, R * 0.55), mixHex(color, '#000000', 0.5), 0.95); // the hub hole (big — the void where the axle was)
        ctx.restore();
        break; }
      case 'weldSpit': { // a bolt head with a NOZZLE and a glowing weld tip
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        fillPoly(ctx, discPts(x, y, r * 0.8), color); strokePoly(ctx, discPts(x, y, r * 0.8), Math.max(0.75, 1.2 * S), edge, 0.9);
        // the nozzle: a short cone toward the player (the spitter's mouth)
        fillPoly(ctx, [[x + c * r * 0.55 - s * r * 0.4, y + s * r * 0.55 + c * r * 0.4],
          [x + c * r * 1.35, y + s * r * 1.35],
          [x + c * r * 0.55 + s * r * 0.4, y + s * r * 0.55 - c * r * 0.4]], color);
        strokePoly(ctx, [[x + c * r * 0.55 - s * r * 0.4, y + s * r * 0.55 + c * r * 0.4],
          [x + c * r * 1.35, y + s * r * 1.35],
          [x + c * r * 0.55 + s * r * 0.4, y + s * r * 0.55 - c * r * 0.4]], Math.max(0.75, 1 * S), edge, 0.9);
        corePx(ctx, x - c * r * 0.3, y - s * r * 0.3, r * 0.2, '#fff4d8', 0.95); // the eye (rear of the head)
        ctx.globalCompositeOperation = 'lighter';
        corePx(ctx, x + c * r * 1.45, y + s * r * 1.45, r * (0.3 + 0.25 * ready) * (0.75 + 0.25 * Math.sin(t * 18)), '#ffd880', 0.9);
        ctx.globalCompositeOperation = 'source-over';
        break; }
      // INKWELL v2 (R46 rework) — the ink swarm on paper: near-black, no
      // glow; the cast differentiates by silhouette (drop / fling / puddle /
      // nib). Paper-white glints are the page showing through.
      case 'inkDrop': { // a teardrop of ink, the point aimed at you
        const a = e.angle;
        ctx.save(); ctx.translate(x, y); ctx.rotate(a);
        const pts = [[0, -r * 1.15], [r * 0.5, -r * 0.15], [r * 0.68, r * 0.45],
          [0, r * 0.85], [-r * 0.68, r * 0.45], [-r * 0.5, -r * 0.15]];
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.1 * S), edge, 0.9);
        corePx(ctx, r * 0.22, -r * 0.05, r * 0.18, '#f2ecda', 0.9); // the page glint
        ctx.restore();
        break; }
      case 'inkFling': { // a flung drop: a head + a bristling tail streak
        const a = e.angle, c = Math.cos(a), s = Math.sin(a);
        line(ctx, x - c * r * 0.4, y - s * r * 0.4, x - c * r * 2.2, y - s * r * 2.2, Math.max(0.8, 1.6 * S), color, 0.85);
        line(ctx, x - c * r * 1.1, y - s * r * 1.1, x - c * r * 1.95, y - s * r * 1.75, Math.max(0.6, 1 * S), color, 0.5); // bristle dash
        ctx.save(); ctx.translate(x, y); ctx.rotate(a);
        const pts = [[0, -r * 0.95], [r * 0.62, -r * 0.05], [r * 0.48, r * 0.6],
          [0, r * 0.8], [-r * 0.48, r * 0.6], [-r * 0.62, -r * 0.05]];
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1 * S), edge, 0.9);
        ctx.restore();
        break; }
      case 'inkPuddle': { // a blot creature: a breathing ink blob, PAPER-WHITE eyes
        const a = e.angle, ph = e.x * 0.05 + e.y * 0.07;
        ctx.save(); ctx.translate(x, y); ctx.rotate(a);
        const n = 8, pts = [];
        for (let k = 0; k < n; k++) {
          const a2 = (k / n) * TAU;
          const rr = r * (0.92 + 0.16 * Math.sin(t * 1.6 + ph + k * 2.1));
          pts.push([Math.cos(a2) * rr, Math.sin(a2) * rr * 0.85]);
        }
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.2 * S), edge, 0.9);
        corePx(ctx, r * 0.38, -r * 0.26, r * 0.15, '#f2ecda', 0.95); // the eyes
        corePx(ctx, r * 0.38, r * 0.26, r * 0.15, '#f2ecda', 0.95); // (page showing through)
        ctx.restore();
        break; }
      case 'nibSpit': { // a small nib facing you: a slit glint + a breather hole
        const a = e.angle;
        ctx.save(); ctx.translate(x, y); ctx.rotate(a);
        const pts = [[r * 1.05, 0], [r * 0.1, r * 0.75], [-r * 0.75, r * 0.42],
          [-r * 0.75, -r * 0.42], [r * 0.1, -r * 0.75]];
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, 1.1 * S), edge, 0.9);
        // b59.23 AC fold: the slit glint WIDENS and brightens with `ready` —
        // the lunge tell this skin was missing (the slit is its lead point).
        line(ctx, r * 0.9, 0, r * 0.12, 0, Math.max(0.6, 0.9 * S * (0.8 + ready * 0.6)), mixHex(color, '#ffffff', 0.5 + ready * 0.3), 0.55 + ready * 0.45); // the slit
        corePx(ctx, 0, 0, r * 0.13, '#f2ecda', 0.9); // the breather (page through)
        ctx.restore();
        break; }
    }
  }

  // b51: the world's form on YOUR shot (player directive: "world form on the
  // player's shots, not glowing balls"). Drawn in the skin's proj color —
  // the world's cut of your light, made literal. source-over, not 'lighter':
  // these are solid objects (inkwell's is dark ink on bright paper, where
  // additive would erase it). Local space: +x = direction of travel.
  // f = form size in CSS px (~4.5-9: a shot must read at phone scale — the
  // b50 enemy-legibility lesson, applied to the player's own channel).
  drawProjForm(name, x, y, ang, f, color) {
    const ctx = this.ctx;
    if (!color) color = '#ffe9a8';
    const edge = mixHex(color, '#000000', 0.45), light = mixHex(color, '#ffffff', 0.55);
    ctx.save();
    ctx.translate(x, y); ctx.rotate(ang);
    // the motion streak: a tapering tail opposite the travel — "yours: fast"
    line(ctx, -f * 0.9, 0, -f * 2.2, 0, Math.max(1, f * 0.4), color, 0.3);
    line(ctx, -f * 0.8, f * 0.35, -f * 1.8, f * 0.55, Math.max(0.7, f * 0.18), color, 0.16);
    switch (name) {
      // ---- inkwell: the study's ink ----
      case 'inkShot': { // a flung drop of ink: the point leads, a bristle trails
        const pts = [[f * 1.15, 0], [f * 0.3, -f * 0.55], [-f * 0.85, -f * 0.38],
          [-f * 1.0, 0], [-f * 0.85, f * 0.38], [f * 0.3, f * 0.55]];
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, f * 0.16), edge, 0.9);
        corePx(ctx, f * 0.35, -f * 0.1, f * 0.16, '#ffd166', 0.9); // b59.30 (player, device): the page-white glint read as a 5th ink (the dart is the same ink). Now the player's bloom gold — the only warm thing in the ink world is yours.
        break; }
      // ---- candy: the wrapper ----
      case 'gummyShot': { // a flying wrapped candy: body + wrapper wings
        for (const s of [-1, 1]) {
          const w = [[-f * 0.4, s * f * 0.35], [-f * 1.5, s * f * 0.95], [-f * 1.15, s * f * 0.05]];
          fillPoly(ctx, w, light); strokePoly(ctx, w, Math.max(0.6, f * 0.1), edge, 0.7);
        }
        const b = [[f * 0.95, 0], [0, -f * 0.68], [-f * 0.95, 0], [0, f * 0.68]];
        fillPoly(ctx, b, color); strokePoly(ctx, b, Math.max(0.75, f * 0.14), edge, 0.9);
        corePx(ctx, f * 0.28, -f * 0.2, f * 0.18, '#ffffff', 0.9); // gloss
        break; }
      // ---- starlight: the sparkle ----
      case 'starShot': { // a sharp 4-point sparkle (the enemy stars are 5-point)
        const pts = [[f * 1.3, 0], [f * 0.26, -f * 0.26], [0, -f * 1.0], [-f * 0.26, -f * 0.26],
          [-f * 1.3, 0], [-f * 0.26, f * 0.26], [0, f * 1.0], [f * 0.26, f * 0.26]];
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.6, f * 0.12), edge, 0.85);
        corePx(ctx, 0, 0, f * 0.26, '#ffffff', 0.95);
        break; }
      // ---- circuit: the data packet ----
      case 'packetShot': { // a chip square, the leading edge hot
        const b = [[f * 0.8, -f * 0.62], [f * 0.8, f * 0.62], [-f * 0.8, f * 0.62], [-f * 0.8, -f * 0.62]];
        fillPoly(ctx, b, color); strokePoly(ctx, b, Math.max(0.75, f * 0.14), edge, 0.9);
        line(ctx, f * 0.8, -f * 0.5, f * 0.8, f * 0.5, Math.max(0.8, f * 0.3), light, 0.95); // hot edge
        corePx(ctx, -f * 0.15, 0, f * 0.2, '#ffffff', 0.85);
        break; }
      // ---- ocean: the pearl ----
      case 'pearlShot': { // a pearl cutting water: a glossy sphere + a wake
        strokeArc(ctx, -f * 1.4, 0, f * 0.5, 0.6, 2.5, Math.max(0.7, f * 0.16), light, 0.55);
        corePx(ctx, 0, 0, f * 0.85, color);
        strokeArc(ctx, -f * 0.18, -f * 0.2, f * 0.42, -2.5, -0.8, Math.max(0.7, f * 0.16), '#ffffff', 0.85); // gloss crescent
        break; }
      // ---- garden: the leaf ----
      case 'seedShot': { // a tossed leaf: pointed oval + a midrib
        const pts = [[f * 1.15, 0], [f * 0.2, -f * 0.72], [-f * 0.9, -f * 0.34],
          [-f * 0.9, f * 0.34], [f * 0.2, f * 0.72]];
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, f * 0.14), edge, 0.9);
        line(ctx, f * 0.95, 0, -f * 0.75, 0, Math.max(0.7, f * 0.14), light, 0.8);
        break; }
      // ---- myth: the hero's arrow ----
      case 'arrowShot': { // shaft, head, fletch
        line(ctx, -f * 1.8, 0, f * 0.45, 0, Math.max(1, f * 0.28), color, 1);
        for (const s of [-1, 1]) {
          line(ctx, -f * 1.8, 0, -f * 2.35, s * f * 0.42, Math.max(0.7, f * 0.18), light, 0.9);
        }
        const h = [[f * 1.3, 0], [f * 0.4, -f * 0.58], [f * 0.4, f * 0.58]];
        fillPoly(ctx, h, color); strokePoly(ctx, h, Math.max(0.6, f * 0.1), edge, 0.85);
        break; }
      // ---- pantry: the sugar cube ----
      case 'cubeShot': { // a flung sugar cube, 3/4 view: a front face + a lit top face
        // b51 AC fold: "sugar is supplied by the tablecloth, not the shape"
        // — a flat square with a dot twinned the circuit chip. Two faces =
        // an object that has corners.
        const front = [[-f * 0.7, -f * 0.18], [f * 0.7, -f * 0.18], [f * 0.7, f * 0.78], [-f * 0.7, f * 0.78]];
        fillPoly(ctx, front, color); strokePoly(ctx, front, Math.max(0.75, f * 0.14), edge, 0.9);
        const top = [[-f * 0.7, -f * 0.18], [f * 0.7, -f * 0.18], [f * 0.95, -f * 0.75], [-f * 0.45, -f * 0.75]];
        fillPoly(ctx, top, light); strokePoly(ctx, top, Math.max(0.75, f * 0.14), edge, 0.9);
        break; }
      // ---- numbers: the chalk tick ----
      case 'chalkShot': { // one bold chalk tick + a smudge trail
        line(ctx, -f * 0.85, f * 0.5, f * 0.85, -f * 0.5, Math.max(1.2, f * 0.62), color, 1);
        line(ctx, -f * 1.15, f * 0.15, -f * 1.95, f * 0.75, Math.max(0.7, f * 0.26), color, 0.4);
        line(ctx, -f * 0.95, -f * 0.6, -f * 1.6, -f * 1.05, Math.max(0.6, f * 0.2), color, 0.3);
        break; }
      // ---- desert: the pebble ----
      case 'stoneShot': { // a thrown pebble: an irregular six, one facet
        const pts = [[f * 0.95, -f * 0.08], [f * 0.55, -f * 0.58], [-f * 0.28, -f * 0.62],
          [-f * 0.95, -f * 0.14], [-f * 0.58, f * 0.58], [f * 0.42, f * 0.52]];
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, f * 0.14), edge, 0.9);
        line(ctx, -f * 0.15, -f * 0.38, -f * 0.4, f * 0.3, Math.max(0.6, f * 0.1), mixHex(color, '#000000', 0.3), 0.7);
        break; }
      // ---- microbe: the spore ----
      case 'cellShot': { // a hurled spore: a cell, nucleus leading, a flagellum
        line(ctx, -f * 0.9, 0, -f * 1.9, f * 0.5, Math.max(0.8, f * 0.18), light, 0.75);
        line(ctx, -f * 1.9, f * 0.5, -f * 2.6, 0, Math.max(0.7, f * 0.15), light, 0.55);
        corePx(ctx, 0, 0, f * 1.0, color);
        strokeArc(ctx, 0, 0, f * 1.0, 0, TAU, Math.max(0.9, f * 0.2), mixHex(color, '#000000', 0.6), 0.9); // the membrane
        corePx(ctx, f * 0.35, -f * 0.12, f * 0.32, mixHex(color, '#000000', 0.45), 1); // the nucleus
        break; }
      // ---- space: the comet shard ----
      case 'shardShot': { // a comet: a bright HEAD leading, a shard body, a tail
        // b51 AC fold: "shard + generic streak — the referent collapses to
        // shard." The comet-ness is the head: a hot white-gold bead on the
        // point, the shard trailing behind it.
        line(ctx, -f * 0.8, 0, -f * 2.6, f * 0.3, Math.max(0.8, f * 0.2), light, 0.55);
        line(ctx, -f * 0.8, f * 0.25, -f * 2.1, f * 0.55, Math.max(0.6, f * 0.13), light, 0.4);
        const pts = [[f * 0.45, 0], [-f * 0.25, -f * 0.55], [-f * 1.15, -f * 0.24],
          [-f * 1.15, f * 0.24], [-f * 0.25, f * 0.55]];
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, f * 0.13), edge, 0.9);
        corePx(ctx, f * 0.55, 0, f * 0.5, '#fff3c0', 1); // the head
        corePx(ctx, f * 0.55, 0, f * 0.24, '#ffffff', 1);
        break; }
      // ---- storm: the bolt ----
      case 'boltShot': { // a lightning zigzag, the point leading
        const pts = [[f * 1.4, -f * 0.05], [f * 0.3, -f * 0.6], [f * 0.52, -f * 0.02],
          [-f * 0.4, -f * 0.02], [f * 0.05, f * 0.62], [-f * 0.62, -f * 0.08]];
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.6, f * 0.12), edge, 0.85);
        break; }
      // ---- swamp: the firefly spark ----
      case 'sparkShot': {
        // R54 device pass: "it looked like I was shooting white dandelion
        // seeds" — a symmetric soft bead + wing arcs reads as drift, not
        // motion. Now a DART of light: bright leading bead + a tapered
        // fading tail along the direction of travel (+x), and one faint wing
        // flick so it still reads as firefly-light, not a bullet.
        corePx(ctx, -f * 1.05, 0, f * 0.18, color, 0.30);           // tail tip
        corePx(ctx, -f * 0.55, 0, f * 0.30, color, 0.5);            // tail mid
        corePx(ctx, -f * 0.05, 0, f * 0.42, color, 0.85);           // body
        corePx(ctx, f * 0.55, 0, f * 0.44, light, 1);               // leading head
        corePx(ctx, f * 0.62, 0, f * 0.2, '#ffffff', 0.95);         // white-hot tip
        strokeArc(ctx, -f * 0.1, -f * 0.28, f * 0.42, -2.6, -0.9, Math.max(0.6, f * 0.10), light, 0.45);
        break; }
      // ---- crystal: the sliver ----
      case 'sliverShot': { // a cut crystal: TWO tones — a bright facet plane at the lead
        // b51 AC fold: the faint facet line couldn't carry "cut crystal" —
        // the sliver twinned the space comet. Now the leading half is a
        // real lighter plane: cut, not streaked.
        const pts = [[f * 1.25, 0], [f * 0.45, -f * 0.36], [-f * 0.75, -f * 0.36],
          [-f * 1.05, 0], [-f * 0.75, f * 0.36], [f * 0.45, f * 0.36]];
        fillPoly(ctx, pts, color);
        fillPoly(ctx, [[f * 1.25, 0], [f * 0.45, -f * 0.36], [f * 0.45, f * 0.36]], light); // the facet plane
        strokePoly(ctx, pts, Math.max(0.75, f * 0.12), edge, 0.9);
        line(ctx, f * 0.45, -f * 0.32, f * 0.45, f * 0.32, Math.max(0.6, f * 0.09), edge, 0.8); // the cut
        corePx(ctx, f * 0.85, -f * 0.08, f * 0.12, '#ffffff', 0.9);
        break; }
      // ---- frost: the broken splinter ----
      case 'splinterShot': { // b59.135 (device: "the projectiles are still far
        // too glowy in the frost level"): a broken-ice splinter — sharp
        // leading tip, a jagged broken rear, the same family as the
        // player's own splinter segments. Solid + source-over: in a BRIGHT
        // world your light is an object, not a glare.
        const pts = [[f * 1.45, 0], [f * 0.55, -f * 0.5], [-f * 0.15, -f * 0.3],
          [-f * 0.45, -f * 0.58], [-f * 1.05, -f * 0.12], [-f * 0.7, f * 0.3],
          [-f * 1.1, f * 0.5], [-f * 0.2, f * 0.4], [f * 0.5, f * 0.58]];
        fillPoly(ctx, pts, color); strokePoly(ctx, pts, Math.max(0.75, f * 0.13), edge, 0.9);
        line(ctx, f * 0.55, -f * 0.5, f * 0.3, 0, Math.max(0.6, f * 0.1), light, 0.85); // a facet catches the light
        corePx(ctx, f * 0.85, -f * 0.08, f * 0.13, '#ffffff', 0.85); // the glint (small — b59.30: a page-white dot is its own object on a bright world)
        break; }
      // ---- mecha: the rivet ----
      case 'rivetShot': { // a fired rivet: cylinder body + a wider head at the lead
        const b = [[-f * 1.0, -f * 0.4], [f * 0.45, -f * 0.4], [f * 0.45, f * 0.4], [-f * 1.0, f * 0.4]];
        fillPoly(ctx, b, color); strokePoly(ctx, b, Math.max(0.7, f * 0.12), edge, 0.9);
        const h = [[f * 0.45, -f * 0.6], [f * 0.95, -f * 0.6], [f * 0.95, f * 0.6], [f * 0.45, f * 0.6]];
        fillPoly(ctx, h, mixHex(color, '#ffffff', 0.25)); strokePoly(ctx, h, Math.max(0.7, f * 0.12), edge, 0.9);
        line(ctx, f * 0.7, -f * 0.38, f * 0.7, f * 0.38, Math.max(0.6, f * 0.12), light, 0.9); // head glint
        break; }
    }
    ctx.restore();
  }

  // R42: the three object Wardens (THE PEPPERMINT / THE PULSAR / THE
  // CORRUPT CORE). Solid body art; the universal red hazard code (arch
  // rings, telegraph line, charge, shockwave) is drawn by the
  // shipped case around this call. color is the pre-lerped hazard red
  // (the probe pipeline re-lerps toward #ffd7d7 here, verbatim). r CSS px.
  // b59.27 (FE act): THE FOUNDRY SLAMS — one crack, drawn as a one-off
  // jagged polyline. (cx, cy, ang, jag) are the world frame; jag = [{t,
  // o}] distance along the line + perpendicular offset, generated ONCE
  // at the roll — the ghost line and the landed crack are the same tear,
  // and no two stomps share geometry (a starburst of damage, never a
  // pattern). k = the heat: 0 = the dim ghost during the lift, 1 = fresh
  // impact, fading over the cool. The dark gap is drawn WIDER than the
  // 46px lethal band (draw fatter, lethal constant — the well-corona
  // pattern): the edge of the gap is the edge of the danger.
  drawCrack(cx, cy, ang, jag, sx, sy, k, ghost, clip = null) {
    const ctx = this.ctx, S = this.ss;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const path = (shift = 0) => {
      ctx.beginPath();
      let first = true;
      for (const q of jag) {
        const px = sx(cx + ca * q.t - sa * (q.o + shift));
        const py = sy(cy + sa * q.t + ca * (q.o + shift));
        if (first) { ctx.moveTo(px, py); first = false; } else ctx.lineTo(px, py);
      }
    };
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    if (clip) { // the room's rim: the tear ends at the wall, not past it
      ctx.beginPath();
      ctx.arc(sx(clip.x), sy(clip.y), (clip.r - 10) * S, 0, Math.PI * 2);
      ctx.clip();
    }
    if (ghost) {
      // the dim dark fracture — the ground already showing where it's
      // going to fail. No glow: the moment it glows before impact it's a
      // second red line and the charge-line split dies.
      ctx.strokeStyle = 'rgba(8, 5, 4, 0.5)';
      ctx.lineWidth = 56 * S;
      path(); ctx.stroke();
      // b59.78 (device): the core line lifts a notch out of the dark floor
      // (32,22,15 @0.6 was unfindable on the phone) — still dark, still no
      // glow: the b59.27 "no second red line" grammar holds.
      ctx.strokeStyle = 'rgba(58, 40, 26, 0.8)';
      ctx.lineWidth = 10 * S;
      path(); ctx.stroke();
    } else {
      // the dark gap — the floor's own absence; it dims as the foundry
      // re-pours its floor, then the crack seals and is gone
      const gapA = 0.92 * (0.35 + 0.65 * k);
      ctx.strokeStyle = `rgba(6, 4, 3, ${gapA.toFixed(3)})`;
      ctx.lineWidth = 56 * S;
      path(); ctx.stroke();
      if (k > 0.02) {
        // the molten rim: white-hot core fading to orange (the mecha
        // threat channel — no hazard red), the far rim offset a few px
        // along the fracture (the brick-bond plates have slipped)
        ctx.strokeStyle = `rgba(255, 122, 26, ${(0.85 * k).toFixed(3)})`;
        ctx.lineWidth = 7 * S;
        path(4); ctx.stroke();
        ctx.strokeStyle = `rgba(255, 240, 210, ${(0.9 * k).toFixed(3)})`;
        ctx.lineWidth = 2.6 * S;
        path(); ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawObjectWarden(x, y, S, r, color, skW, tele, ph, ang = 0, well = 0, spin = 0, wellTell = false) {
    const ctx = this.ctx;
    const t = this.bgTime;
    // color is the caller's PRE-lerped hazard red: drawEnemy already lerps
    // #ff5252 -> #ffd7d7 by tele*0.8. The probe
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
      // R59.21 (N.2 gate): the boss is >= 1.5× the player's perceived size —
      // the disc R 1.15 → 1.3 (the gummy player is a BIG body; the candy has
      // to be bigger than it at a glance).
      // b59.28 (FE act): the Candy Vortex spins the disc up while it throws
      // (spin: 0 idle, 1 the spiral is live) — the swirl is the clock.
      const R = r, rot = t * (0.5 + 3.5 * spin); // b59.140: the 1.3 moved to the sim (tune.rScale) — the drawn disc IS the hitbox (1:1), pixels unchanged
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
    } else if (obj === 'shark') { // THE GREAT WHITE — R58.9 AC rework #2:
      // the straight shark silhouette always faced down the fight axis and
      // stacked into a "hazard column" in every still. Now the bodyline
      // ARCHES along its length (the leviathan's non-zero-arch principle):
      // head straight, the curve grows toward the tail, a wobble breathes
      // the depth — a shark in the still, alive in motion.
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      // R59.21 (N.2 gate): 1.5× the player's perceived size — the ocean
      // player IS a big fish, so the GREAT WHITE grows with it: L 1.5 → 1.85
      // and the slab fattens 0.5 → 0.6r (the arch's offset rule — beat the
      // body's half-width — still holds: 1.0r max > 0.6r).
      const L = r * 1.95;
      // The offset must beat the body's HALF-WIDTH (0.6r) mid-body or the
      // curve is swallowed by the slab (re-shoot caught it) — 1.0r max.
      const arch = (lx) => {
        const u = lx / L; // 1.1 head → -1.4 tail
        const f = Math.min(1.15, Math.max(0.15, (1.05 - u) / 2));
        return Math.sin(0.85 + 0.75 * ((1.05 - u) / 2.15) + 0.35 * Math.sin(t * 1.6 - u * 0.9)) * r * 1.0 * f;
      };
      const body = [[L * 1.1, 0], [L * 0.5, r * 0.6], [-L * 0.9, r * 0.36], [-L * 1.05, 0],
                    [-L * 0.9, -r * 0.36], [L * 0.5, -r * 0.6]].map(([bx2, by2]) => [bx2, by2 + arch(bx2)]);
      fillPoly(ctx, body, bodyC); strokePoly(ctx, body, Math.max(1, 2.5 * S), edgeC);
      const dorsal = triPts([-L * 0.1, -r * 0.34 + arch(-L * 0.1)], [L * 0.2, -r * 1.05 + arch(L * 0.2)], [L * 0.55, -r * 0.32 + arch(L * 0.55)]);
      fillPoly(ctx, dorsal, bodyC); strokePoly(ctx, dorsal, Math.max(1, 2 * S), edgeC);
      const tail = triPts([-L * 0.9, arch(-L * 0.9)], [-L * 1.4, -r * 0.55 + arch(-L * 1.4)], [-L * 1.4, r * 0.42 + arch(-L * 1.4)]);
      fillPoly(ctx, tail, bodyC); strokePoly(ctx, tail, Math.max(1, 2 * S), edgeC);
      corePx(ctx, L * 0.7, -r * 0.16 + arch(L * 0.7), r * 0.14, '#ffffff');
      for (let i = 0; i < 3; i++) {
        const gx = L * 0.2 - i * r * 0.2, ga = arch(gx);
        line(ctx, gx, -r * 0.3 + ga, gx, r * 0.2 + ga, Math.max(0.8, 1.2 * S), edgeC, 0.6);
      }
      ctx.restore();
    } else if (obj === 'hornet') { // THE HORNET — a big striped wasp, head toward you
      // R59.21 (N.2 gate): 1.5× the player's perceived size — the ladybug
      // player is a full beetle body, so the HORNET scales up as a whole
      // (abdomen 0.7 → 0.95r, stinger 1.65 → 2.15r, wings 1.1 → 1.4r flap):
      // the wasp stays a wasp, just properly the biggest thing in the meadow.
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      const flap = 0.6 + 0.4 * Math.sin(t * 12);
      for (const off of [-1, 1]) fillPoly(ctx, roundedRectPts(-r * 0.13, off * r * 0.96 * flap, r * 0.64, r * 1.4 * flap, r * 0.26, off * 0.3), light, 0.45);
      const ab = discPts(-r * 0.9, 0, r * 0.95);
      fillPoly(ctx, ab, bodyC); strokePoly(ctx, ab, Math.max(1, 2.2 * S), edgeC);
      for (let i = 0; i < 3; i++) line(ctx, -r * 0.9 - r * 0.36 + i * r * 0.39, -r * 0.65, -r * 0.9 - r * 0.36 + i * r * 0.39, r * 0.65, Math.max(1, 2 * S), edgeC, 0.85);
      const stinger = triPts([-r * 1.7, 0], [-r * 2.15, -r * 0.18], [-r * 2.15, r * 0.18]);
      fillPoly(ctx, stinger, edgeC);
      fillPoly(ctx, discPts(0, 0, r * 0.64), bodyC); strokePoly(ctx, discPts(0, 0, r * 0.64), Math.max(1, 2 * S), edgeC);
      const hd = discPts(r * 0.7, 0, r * 0.45);
      fillPoly(ctx, hd, bodyC); strokePoly(ctx, hd, Math.max(1, 2 * S), edgeC);
      corePx(ctx, r * 0.76, -r * 0.18, r * 0.15, '#ffffff');
      for (const off of [-1, 1]) line(ctx, r * 0.76, off * r * 0.26, r * 1.22, off * r * 0.7, Math.max(0.8, 1.2 * S), edgeC, 0.8);
      ctx.restore();
    } else if (obj === 'gorgon') { // THE GORGON — a medusa head, face toward you
      // R43 FE fold #2: the v1's 9 straight radial spikes read "spiked sun /
      // sea urchin," not Medusa. Now SNAKES — S-curved gold-shifted strokes
      // that travel and wave (the HAIR is the read), a gold laurel across the
      // brow, and a distinct face. The red stays the hazard; the gold says
      // "the temple's boss."
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      // R59.21 (N.2 gate): 1.5× the player's perceived size — the face grows
      // 0.72 → 0.95r and the snake HAIR (the identity) reaches 1.6 → 1.95r.
      const snakeC = mixHex(bodyC, '#e8c868', 0.5); // gold-shifted = hair, not spikes
      for (let i = 0; i < 11; i++) {
        const a = (Math.PI - 1.35) + i * (2.7 / 10);
        let px = Math.cos(a) * r * 0.45, py = Math.sin(a) * r * 0.45;
        for (let k = 1; k <= 3; k++) {
          const f = k / 3;
          const wob = Math.sin(t * 2.5 + i * 0.9 + f * 3.5) * r * 0.17 * f;
          const nx = Math.cos(a) * r * (0.45 + f * 1.5) - Math.sin(a) * wob;
          const ny = Math.sin(a) * r * (0.45 + f * 1.5) + Math.cos(a) * wob;
          line(ctx, px, py, nx, ny, Math.max(1, 2.0 * S), snakeC, 0.9);
          px = nx; py = ny;
        }
        corePx(ctx, px, py, r * 0.14, snakeC, 0.95); // the snake's head
      }
      const face = discPts(r * 0.15, 0, r * 0.95);
      fillPoly(ctx, face, bodyC); strokePoly(ctx, face, Math.max(1, 2.5 * S), edgeC);
      for (let i = 0; i < 5; i++) { // a gold laurel across the brow
        const la = -0.55 + i * 0.275;
        corePx(ctx, r * 0.15 + Math.cos(la) * r * 0.72, -r * 0.42 + Math.sin(la) * r * 0.2, r * 0.12, '#e8c868', 0.85);
      }
      corePx(ctx, r * 0.45, -r * 0.25, r * 0.2, '#ffffff');
      corePx(ctx, r * 0.45, r * 0.25, r * 0.2, '#ffffff');
      ctx.restore();
    } else if (obj === 'spoon') { // THE SPOON — a giant steel spoon, bowl toward you
      // b59.88 (AC #2, device: "the spoon still sucks"): the blob-on-a-stick
      // is dead. The spoon now has ANATOMY — an elliptical dished bowl
      // (recessed well + specular glint), a neck that narrows where it meets
      // the bowl, a handle tapering to a flat butt. Steel is the FORM (a
      // real spoon is steel — the form sells the object); the HAZARD at
      // rest is the spoon's own THEME-BLUE presence light (the glow pool
      // on the cloth under the bowl — drawn first, below; the red rim line
      // was cut on device: "the spoon looks good apart from the red
      // circle", the amber was cut: "doesn't blend into the red", and the
      // player set the final colour: "a blue colour would be better to
      // match the enemy colour"). The universal red stays where it always
      // was (telegraph line, charge); at telegraph the steel also heats
      // toward the red. R59.21's gate holds: the bowl's max radius is
      // still 1.05r.
      const steel = tele > 0 ? mixHex('#c8ccd4', bodyC, 0.45 * tele) : '#c8ccd4';
      const steelDark = tele > 0 ? mixHex('#8f95a0', bodyC, 0.45 * tele) : '#8f95a0';
      const bc = 1.18 * r, bRx = 1.05 * r, bRy = 0.78 * r;
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      // b59.88 — the spoon's presence light, through four device calls:
      // (1) "the spoon looks good apart from the red circle" — the red rim
      // LINE was cut (a ring painted on steel reads as a circle on a
      // plate); (2) AC re-verify: the replacement glow must be a visible
      // fact at rest, not a whisper the check eats (the firefly-lantern
      // guardrail); (3) "the amber halo is to faint to see" → near-opaque
      // pool (a value lift, not a hue tint); (4) "it's transparent orange
      // on red" → "a blue colour would be better to match the enemy
      // colour" — the FINAL call: the pool is the THEME'S threat BLUE (the
      // enemy's own channel), complementary to the gingham's red. The
      // steel stays a clean object, the light is the only thing that says
      // "do not touch": quiet at rest, loud at telegraph. The decorative
      // cutlery stays cold; the universal red stays on the telegraph line
      // + charge.
      const glowA = 0.85 + 0.10 * tele;
      const hg = ctx.createRadialGradient(bc, 0, bRx * 0.25, bc, 0, bRx * 1.7);
      hg.addColorStop(0, 'rgba(150, 215, 255, ' + glowA.toFixed(3) + ')');
      hg.addColorStop(0.55, 'rgba(70, 150, 235, ' + (glowA * 0.55).toFixed(3) + ')');
      hg.addColorStop(1, 'rgba(70, 150, 235, 0)');
      ctx.globalAlpha = ph;
      ctx.fillStyle = hg;
      ctx.beginPath(); ctx.arc(bc, 0, bRx * 1.7, 0, TAU); ctx.fill();
      // the handle: flat butt, tapering into the neck
      const hdl = [[-2.05 * r, -0.15 * r], [-0.6 * r, -0.10 * r], [-0.6 * r, 0.10 * r], [-2.05 * r, 0.15 * r], [-2.2 * r, 0]];
      fillPoly(ctx, hdl, steel); strokePoly(ctx, hdl, Math.max(1, 2 * S), edgeC);
      // a glint along the handle's top edge
      line(ctx, -2.0 * r, -0.07 * r, -0.75 * r, -0.045 * r, Math.max(1, 1.4 * S), mixHex(steel, '#ffffff', 0.55), 0.6);
      // the neck: narrows where it meets the bowl
      const neck = [[0.3 * r, -0.17 * r], [-0.62 * r, -0.10 * r], [-0.62 * r, 0.10 * r], [0.3 * r, 0.17 * r]];
      fillPoly(ctx, neck, steel); strokePoly(ctx, neck, Math.max(1, 1.6 * S), edgeC);
      // the bowl: an ellipse (seen from just above), dished
      ctx.beginPath(); ctx.ellipse(bc, 0, bRx, bRy, 0, 0, TAU);
      ctx.fillStyle = steel; ctx.fill();
      ctx.lineWidth = Math.max(1, 2.5 * S); ctx.strokeStyle = edgeC; ctx.stroke();
      // the recessed well (the dish)
      ctx.beginPath(); ctx.ellipse(bc + 0.05 * r, 0.02 * r, bRx * 0.70, bRy * 0.60, 0, 0, TAU);
      ctx.fillStyle = steelDark; ctx.fill();
      // a specular glint on the upper-left rim
      ctx.beginPath(); ctx.ellipse(bc, 0, bRx * 0.965, bRy * 0.90, 0, Math.PI * 1.08, Math.PI * 1.34);
      ctx.lineWidth = Math.max(1, 1.8 * S);
      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = 0.7 * ph;
      ctx.stroke();
      ctx.restore();
    } else if (obj === 'infinity') { // THE OROBOROS — a giant chalk lemniscate
      // The blackboard's boss: two chalk loops that breathe and drift. Chalk
      // = double stroke (a wide dark under-line + a bright chalk line), the
      // Warden's red body colour is the hazard, the light inner stroke is the
      // chalk's worn heart.
      // b44 FE fold #2: Warden scale — reach 1.17r → 1.6r (a boss, not a
      // big pickup).
      // b59.117 (player: "maybe blackboard warden twice as big"): draw-only
      // ×2 — the exact b59.49 scorpion precedent (the identical call, the
      // R59.15 thunderbird ruling: a boss's place in the world is a draw
      // call, not a balance change — hitbox untouched, the fight stands).
      // The lemniscate's chalk strokes thicken with it (a bigger chalk
      // stroke, on-board).
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang * 0.3 + Math.sin(t * 0.7) * 0.15); // b59.140: the ×2 moved to the sim (tune.rScale) — the drawn loops ARE the hitbox (1:1), pixels unchanged
      const p = 1 + 0.05 * Math.sin(t * 1.4);
      // b44 rep pass: v1's loops overlapped — a VENN DIAGRAM. b45 AC fold:
      // two TANGENT circles still read as Venn (the loops never pinch). Now
      // a true Bernoulli lemniscate — one chalk curve pinched to a point at
      // the centre: x = a·cos t/(1+sin²t), y = a·sin t·cos t/(1+sin²t).
      const a = 1.7 * r * p; // half-width (the loops reach ±a at t=0, π)
      const N = 72, pts = [];
      for (let i = 0; i < N; i++) {
        const th = i / N * TAU, s = Math.sin(th), c = Math.cos(th), d = 1 + s * s;
        pts.push([a * c / d, a * s * c / d]);
      }
      strokePoly(ctx, pts, Math.max(2, 5 * S), edgeC, 0.9, false);
      strokePoly(ctx, pts, Math.max(1.5, 3.2 * S), bodyC, 0.95, false);
      for (let i = 0; i < N; i++) { pts[i][0] *= 0.78; pts[i][1] *= 0.78; } // the worn chalk heart
      strokePoly(ctx, pts, Math.max(1, 1.6 * S), light, 0.8, false);
      corePx(ctx, 0, 0, r * 0.16, '#ffffff');
      ctx.restore();
    } else if (obj === 'scorpion') { // THE SCORPION — fat open claws, splayed legs, a jointed tail over the back, a small stinger
      // b44 FE fold #2: Warden scale ×1.25.
      // b44 rep pass (Art Critic): v1 read as "a caterpillar / lumpy comma".
      // b44.1 PLAYER CALL (live frame): v2 read PHALLIC — three tapering
      // body discs stacked into a column, the tail ending in a big BRIGHT
      // BULB at its tip, and the "crescent" pincers sweeping ~293° so they
      // read as fat rings crowning the column. Now: a transverse CARAPACE
      // (a disc, not a taper) + splayed LEGS + OPEN C-claws (~230° sweep,
      // mouth-facing) + a SMALL stinger (short dark needle, tiny bright
      // tip) that arcs over the REAR — nothing tapers toward a bulb.
      // R59.21 (true-min probe + QA MAJOR): the Warden IS tune-scaled
      // (spawnWarden → applyWorldTune), so the Dune Sea's scorpion drew at
      // 0.95× and sat at 1.46× the lizard. A draw-only ×1.08 (hitbox r40
      // untouched — the R59.15 thunderbird precedent) restores the boss's
      // place as the biggest thing in the waste.
      // b59.49 (player: "the scorpion warden should be twice as big"): the
      // draw-only ×1.08 (R59.21) becomes ×2.16 — double the perceived body,
      // hitbox r38 untouched (the fight is tuned — "the boss fight there is
      // really good now" — and the thunderbird precedent, R59.15: a boss's
      // PLACE in the waste is a draw call, not a balance change).
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang); // b59.140: the 2.16 moved to the sim (tune.rScale) — the drawn scorpion IS the hitbox (1:1), pixels unchanged
      const sway = Math.sin(t * 2.2) * r * 0.08;
      // legs: 3 per side, splayed under the carapace (the creature read)
      for (const off of [-1, 1]) {
        for (let i = 0; i < 3; i++) {
          const lx = r * (0.28 - i * 0.36);
          line(ctx, lx, off * r * 0.16, lx - r * 0.14, off * (r * (0.5 + i * 0.08)), Math.max(1, 1.6 * S), edgeC, 0.85);
        }
      }
      // tail: 5-joint ribbon arcing back over the REAR (tip above the
      // carapace's back third — off the body's central axis)
      const P0 = [-r * 0.5, r * 0.05], P1 = [-r * 1.05, -r * 0.75],
            P2 = [-r * 0.3, -r * 0.95 + sway];
      const bez = (s) => {
        const u = 1 - s;
        return [u * u * P0[0] + 2 * u * s * P1[0] + s * s * P2[0],
                u * u * P0[1] + 2 * u * s * P1[1] + s * s * P2[1]];
      };
      let prev = bez(0);
      for (let i = 1; i <= 4; i++) {
        const p = bez(i / 4);
        line(ctx, prev[0], prev[1], p[0], p[1], Math.max(1.5, (3.4 - i * 0.45) * S), edgeC, 0.9);
        const seg = discPts((prev[0] + p[0]) / 2, (prev[1] + p[1]) / 2, r * (0.3 - i * 0.04));
        fillPoly(ctx, seg, bodyC); strokePoly(ctx, seg, Math.max(0.8, 1.3 * S), edgeC, 0.9);
        prev = p;
      }
      // stinger: a SHORT dark needle + a TINY bright tip (v2's big bright
      // bulb at the column's end was the phallic read)
      const na = Math.atan2(P2[1] - P1[1], P2[0] - P1[0]);
      const nd = triPts([prev[0], prev[1]],
        [prev[0] + Math.cos(na - 0.42) * r * 0.32, prev[1] + Math.sin(na - 0.42) * r * 0.32],
        [prev[0] + Math.cos(na + 0.42) * r * 0.32, prev[1] + Math.sin(na + 0.42) * r * 0.32]);
      fillPoly(ctx, nd, edgeC);
      corePx(ctx, prev[0], prev[1], r * 0.11, light, 0.9);
      // carapace: a transverse disc + a head disc (a cluster, not a taper)
      const el = (cx, cy, rx, ry) => { const p = []; for (let i = 0; i < 20; i++) { const a = i / 20 * TAU; p.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); } return p; };
      const body = el(-r * 0.08, 0, r * 0.46, r * 0.44);
      fillPoly(ctx, body, bodyC); strokePoly(ctx, body, Math.max(1, 2 * S), edgeC);
      const head = discPts(r * 0.42, 0, r * 0.27);
      fillPoly(ctx, head, bodyC); strokePoly(ctx, head, Math.max(1, 1.8 * S), edgeC);
      // pincers: two OPEN C-claws (sweep ~4 rad, opening toward the mouth
      // line) — the at-a-glance read
      for (const off of [-1, 1]) {
        const px = r * 1.06, py = off * r * 0.62;
        const gap = Math.atan2(-off * 0.62, 0.42 - 1.06); // claw opens toward the mouth line
        line(ctx, r * 0.55, off * r * 0.2, px, py, Math.max(1.5, 2.4 * S), edgeC, 0.85); // the arm
        strokeArc(ctx, px, py, r * 0.46, gap - 2.0, gap + 2.0, Math.max(3, r * 0.3), bodyC, 0.95, false);
        for (const e2 of [gap - 2.0, gap + 2.0]) // claw tips
          corePx(ctx, px + Math.cos(e2) * r * 0.46, py + Math.sin(e2) * r * 0.46, r * 0.1, light, 0.95);
      }
      corePx(ctx, r * 0.52, -r * 0.14, r * 0.09, '#ffffff');
      ctx.restore();
    } else if (obj === 'leviathan') { // THE LEVIATHAN — a long undulating deep-sea serpent, maw toward you
      // b44 rep pass (Art Critic): the stretched 6-spike orb read "a spiky
      // sun — no body, no tail, no maw." Now a LONG undulating body (the
      // read), a broad tail fin, small dorsal spikes in the skin's teal
      // spore, and a bright maw — a creature, not a sun. The undulation is
      // the life of it (the deep drifts).
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      const und = t * 2.0;
      const sp = (skW && skW.spore) || '#7fe8d0';
      // R59.16 (AC): the grid's true collision — OCEAN↔ABYSS, "a red thing
      // on teal water, twice." The body leaves the hazard red: a PALE GHOST
      // EEL (a bioluminescent deep-dweller — the gorgon's gold-hair
      // precedent: the world's material on the body, the red stays the
      // hazard). The red code stays where it belongs: the 3.4× alarm halo,
      // the white-hot telegraph, the violet ring, the shockwave.
      const ghost = mixHex(sp, '#ffffff', 0.42);
      // R58.9 AC rework #2 + R59 re-shoot: the old tight wave stacked the
      // 6 discs into a jagged PILLAR in any still — "a hazard totem, not a
      // fish". Now a true arch: head runs straight (the maw leads), curve
      // grows toward the tail. Two still-frame traps, both caught by
      // re-shoots: (1) a pure-sin curve crosses flat twice per cycle —
      // so a CONSTANT arch angle (1.25s + 0.9, sin always >= 0.78) with
      // the wobble modulating depth (±0.55 rad) — it breathes, never
      // straightens; (2) the arch must beat the disc radius or the S gets
      // swallowed by the body width — hence the slim body (0.46r head)
      // and amplitude 0.12r → 0.97r head-to-tail.
      // R59.21 (N.2 gate): 1.5× the player's perceived size — the eel
      // fattens (head 0.46 → 0.52r) and reaches (span 1.9 → 2.0r, tail fin
      // 0.55 → 0.65r). The arch must still beat the disc radius: 0.12 → 0.95
      // amplitude vs a 0.52r head holds the S read.
      const curve = (s) => Math.sin(1.25 * s + 0.9 + 0.55 * Math.sin(und * 0.8 - s * 1.8)) * r * (0.12 + 0.95 * s);
      // dorsal spikes (under the body): small, along the back — the base
      // sits OUTSIDE the slimmed body edge so the tips still read (R59)
      for (let i = 1; i <= 4; i++) {
        const s = i / 5;
        const bx = r * (0.55 - s * 1.75), by = curve(s);
        const h = r * (0.34 - s * 0.05), hb = by - r * (0.4 + 0.18 * s);
        fillPoly(ctx, triPts([bx - r * 0.14, hb], [bx, hb - h], [bx + r * 0.14, hb]), sp, 0.85);
      }
      // body: 6 discs, tail → head (so the head draws last, on top).
      // R59: slimmer (0.62 → 0.46 head) — a snake, not a pillar; the
      // slimmer body lets the arch read as an S instead of a column.
      for (let i = 5; i >= 0; i--) {
        const s = i / 5;
        const bx = r * (0.7 - s * 2.0), by = curve(s);
        const seg = discPts(bx, by, r * (0.56 - s * 0.09));
        fillPoly(ctx, seg, ghost); strokePoly(ctx, seg, Math.max(1, 2.2 * S), edgeC);
      }
      // the tail fin — a broad wedge past the last segment
      const tx = r * (0.7 - 2.0), ty = curve(1);
      const tail = triPts([tx, ty],
        [tx - r * 0.65, ty - r * 0.6 + Math.cos(und * 0.8 - 3.1) * r * 0.25],
        [tx - r * 0.65, ty + r * 0.6 + Math.cos(und * 0.8 - 3.1) * r * 0.25]);
      fillPoly(ctx, tail, ghost); strokePoly(ctx, tail, Math.max(1, 2 * S), edgeC);
      // the maw (bright, forward) + the eye (white, up) + GILLS — three
      // short slashes on the neck behind the eye: the b57 gill lines
      // stayed, the silhouette now says fish first, hazard never.
      // (R59: re-anchored to the slimmed head, 0.46r.)
      corePx(ctx, r * 0.6, r * 0.12, r * 0.16, light, 0.95);
      corePx(ctx, r * 0.42, -r * 0.26, r * 0.11, '#ffffff');
      for (let i = 0; i < 3; i++) {
        const gx = r * (0.14 + i * 0.13);
        line(ctx, gx, -r * 0.15, gx + r * 0.05, r * 0.13, Math.max(1, 1.4 * S), edgeC, 0.85, false);
      }
      ctx.restore();
    } else if (obj === 'glacier') { // THE GLACIER — a crown of jagged ice shards
      // b44 rep pass (Art Critic): the 12-spike orb read "a pink sun — the
      // word glacier does not survive contact with this frame." Now a
      // CROWN of jagged ice shards (the world's named referent) in the
      // skin's pale-ice spore over a dark crevasse base, a bright glacial
      // heart. Shards sway slowly — ice calves, it doesn't spin.
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      const ice = mixHex((skW && skW.spore) || '#9fd8ff', '#ffffff', 0.3);
      const base = discPts(0, r * 0.28, r * 0.62);
      fillPoly(ctx, base, (skW && skW.void) || '#101f30');
      strokePoly(ctx, base, Math.max(1, 2.2 * S), edgeC);
      for (let i = 0; i < 7; i++) {
        const a = -Math.PI / 2 + (i - 3) * 0.33 + Math.sin(t * 0.7 + i * 1.2) * 0.035;
        const L = r * (1.35 + ((i * 37) % 3) * 0.28) * (i === 3 ? 1.3 : 1);
        const b = r * 0.3;
        const tip = [Math.cos(a) * L, Math.sin(a) * L + r * 0.28];
        const lft = [Math.cos(a + 0.24) * b, Math.sin(a + 0.24) * b + r * 0.34];
        const rgt = [Math.cos(a - 0.24) * b, Math.sin(a - 0.24) * b + r * 0.34];
        const shard = [lft, tip, rgt];
        fillPoly(ctx, shard, i % 2 ? ice : mixHex(ice, '#ffffff', 0.35));
        strokePoly(ctx, shard, Math.max(0.8, 1.6 * S), edgeC, 0.9);
      }
      corePx(ctx, 0, r * 0.1, r * 0.2, light, 0.95); // the glacial heart
      ctx.restore();
    } else if (obj === 'phage') { // THE PHAGE — the dish's apex predator
      // (b59.24, the AC's Garden↔Microbe rhyme: the grid's only surviving
      // first-glance pair was "a red round Warden over a green field of pale
      // dots, twice". The body leaves the hazard red for a VIOLET PHAGE —
      // the R59.16 ghost-eel precedent: the world's own material on the
      // body, the red stays where it belongs (alarm halo, telegraph,
      // shockwave).) A T4, drawn as the classic referent: an icosahedral
      // head leading (facing the player), a telescoping tail sheath, and
      // six gripping leg fibres fanning from the base. No face — a
      // pathogen, not a creature (the virus's rule, kept).
      // Size: head 1.4r + tail to -2.85r keeps the d ≥ 1.5× player floor
      // with the campaign's normal margin (Case N.2; 3.06× measured).
      // b59.24 (FE directive): the IDLE — the tail telegraphs with a slow
      // contraction plus an occasional FLICK (a narrow pow-window × a fast
      // sine — a twitch, not a wobble), and the six legs GRIP in a traveling
      // flex. An apex organism on the watch, not a crystal on a stand; the
      // tail contraction is the telegraph seed for a future injection verb.
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      const sp = (skW && skW.spore) || '#8f5cf5';
      const headC = mixHex(sp, '#ffffff', 0.18);
      const sheathC = mixHex(sp, '#000000', 0.12);
      // the tail group: a slow telescoping contraction, flicked about the
      // collar joint (the pivot) — the collar and head stay put
      const tx0 = -r * (1.9 + 0.05 * Math.sin(t * 0.9 - 1.2));
      const flick = Math.pow(Math.max(0, Math.sin(t * 0.55)), 12) * 0.05 * Math.sin(t * 9.5);
      ctx.save(); ctx.translate(-r * 0.85, 0); ctx.rotate(flick); ctx.translate(r * 0.85, 0);
      // leg fibres first (they sit under the body): 6, fanning back from
      // the base plate (3 per side, 26°/60°/94° off -x), each GRIPPING in a
      // traveling flex — the tips inch, out of phase, like a hold
      for (let i = 0; i < 6; i++) {
        const k = i % 3;
        const a = Math.PI + (k === 0 ? 0.45 : k === 1 ? 1.05 : 1.64) * (i < 3 ? -1 : 1)
          + Math.sin(t * 0.8 + i * 1.7) * 0.05;
        const len = r * (1 + 0.08 * Math.sin(t * 1.3 + i * 1.05));
        const bx = tx0 - r * 0.12;
        const tx = bx + Math.cos(a) * len, ty = Math.sin(a) * len;
        line(ctx, bx, 0, tx, ty, Math.max(1, 1.4 * S), sp, 0.9);
        corePx(ctx, tx, ty, r * 0.07, mixHex(sp, '#ffffff', 0.4), 0.9);
      }
      // the telescoping tail: sheath (two band ticks riding the tube) +
      // base flange — the tube's end follows the contraction
      const shc = (-r * 0.85 + tx0) / 2, shw = r * 0.85 - tx0;
      fillPoly(ctx, roundedRectPts(shc, 0, shw, r * 0.72, r * 0.08), sheathC);
      strokePoly(ctx, roundedRectPts(shc, 0, shw, r * 0.72, r * 0.08), Math.max(1, 1.6 * S), edgeC);
      for (const f of [0.3, 0.65]) {
        const bx = -r * 0.85 + (tx0 + r * 0.85) * f;
        line(ctx, bx, -r * 0.36, bx, r * 0.36, Math.max(0.75, 1 * S), edgeC, 0.7, false);
      }
      fillPoly(ctx, roundedRectPts(tx0 - r * 0.125, 0, r * 0.25, r * 0.96, r * 0.06), sheathC);
      strokePoly(ctx, roundedRectPts(tx0 - r * 0.125, 0, r * 0.25, r * 0.96, r * 0.06), Math.max(1, 1.4 * S), edgeC);
      ctx.restore(); // the flick pivot
      fillPoly(ctx, roundedRectPts(-r * 0.7, 0, r * 0.3, r * 0.56, r * 0.08), headC);
      // the icosahedral head (a vertex leads toward the player) + facets
      // + the DARK NUCLEUS (the world's own language: bright body, dark
      // membrane, dark nucleus — the ciliate's, at boss scale)
      const hx = r * 0.55, hr = r * 1.4;
      const head = [];
      for (let i = 0; i < 6; i++) {
        const a = i * TAU / 6;
        head.push([hx + Math.cos(a) * hr, Math.sin(a) * hr]);
      }
      fillPoly(ctx, head, headC); strokePoly(ctx, head, Math.max(1, 2.2 * S), edgeC);
      for (const fa of [0, 2 * Math.PI / 3, 4 * Math.PI / 3]) {
        line(ctx, hx, 0, hx + Math.cos(fa) * hr * 0.92, Math.sin(fa) * hr * 0.92, Math.max(0.6, 1 * S), mixHex(sp, '#ffffff', 0.5), 0.45, false);
      }
      corePx(ctx, hx, 0, r * 0.32, edgeC, 0.85);
      ctx.restore();
    } else if (obj === 'redGiant') { // THE RED GIANT — a limb-darkened red-orange star
      // The belt's boss: a huge star. b44 FE fold #6: the corona is warm
      // EMBER/ORANGE-GOLD, not red (the shockwave telegraph owns "red").
      // b44 rep pass (Art Critic): v1 read as "a pink cratered PLANET with
      // ring arcs" — the pink spore body + dark sunspots = craters, the
      // three constant-radius corona arcs = a planetary ring, the white
      // core = a bright crater. A star has no surface features and no
      // rings: now a LIMB-DARKENED red-orange disc (bright heart, dark
      // limb), a continuous photosphere limb that HUGS the edge (a ring
      // floats away from the body), and flare lobes that extend OUTWARD
      // from the limb (the corona) — their radius pulses, so they never
      // form a locked circle. No spots, no white crater, no face.
      const pulse = 1 + 0.04 * Math.sin(t * 0.9);
      // b59.25 (FE act): THE STAR FALLS — while the well is live the star
      // SWELLS a visible step and RED-SHIFTS: deeper red, everything else
      // holding. Deliberately the OPPOSITE of the phase heat-tint (which
      // goes white-hot as the fight heats) — the two tints pull opposite
      // ways and can never be confused. The corona goes quiet: the
      // energy is going IN.
      // b59.115 (player: "audio shouldn't be THE cue — many users play
      // without sound"): the tell ramped IN from zero, so frame one was a
      // NORMAL star and only the rumble warned. The visual lead (swell,
      // red-shift, corona quiet, ripples) now holds the frame-1 floor from
      // windup frame one: while the star is telling (wellSwell) the lead
      // never drops below 2×tellFloor, and the ripple peak alpha
      // (0.5 × 2×floor) IS the floor. Render-side only — the sim's pull
      // still ramps in with wellAmt, the game is unchanged.
      const wv = wellTell ? Math.max(well, 2 * CFG.warden.tellFloor) : well;
      const R = r * pulse * (1 + 0.16 * wv); // b59.140: the 1.5 moved to the sim (tune.rScale) — the star's disc IS the hitbox (1:1), pixels unchanged
      const bodyW = wv > 0 ? mixHex(bodyC, '#8a1020', 0.5 * wv) : bodyC;
      const flareMul = 1 - 0.45 * wv;
      for (let i = 0; i < 4; i++) {
        const a = t * 0.12 + (i / 4) * TAU;
        const fl = (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 1.1 + i * 2.1))) * flareMul;
        strokeArc(ctx, x, y, R * 1.05 + fl * R * 0.4, a - 0.8 * fl, a + 0.8 * fl, Math.max(2, 5 * S), '#ff9638', 0.5 * fl, true);
        strokeArc(ctx, x, y, R * 1.03 + fl * R * 0.24, a - 0.45 * fl, a + 0.45 * fl, Math.max(1.5, 3 * S), '#ffd27a', 0.55 * fl, true);
      }
      const body = discPts(x, y, R);
      fillPoly(ctx, body, bodyW);                                  // dark limb (red-shifted)
      fillPoly(ctx, discPts(x, y, R * 0.78), mixHex(bodyW, '#ff9638', 0.45), 0.92); // warm mid
      fillPoly(ctx, discPts(x, y, R * 0.45), mixHex(bodyW, '#ffd27a', 0.5), 0.92);  // bright heart (holds — the contrast is the read)
      strokePoly(ctx, body, Math.max(1, 2.8 * S), edgeC);
      // the photosphere limb — continuous, hugging the disc (additive)
      strokeArc(ctx, x, y, R * 0.98, 0, TAU, Math.max(1.5, 2.5 * S), '#ffb060', 0.55, true);
      // b59.67 (device: "add some suction indicators like a ripple
      // inwards"): while the well is live, INWARD ripples — rings born at
      // the well's true radius, pulled into the star, fading as they go.
      // The room leans IN; this is what you watch. Starlight-blue, not
      // hazard red: the well never damages — the red star is the hazard
      // (drifting INTO it is the read).
      if (wv > 0) {
        const WR = (this.game.arena ? this.game.arena.r * 2 : CFG.warden.acts.well.radius) * S; // b59.139: ripples are born at the well's TRUE reach (2× arena — the sim's full-arena pull), not the old fixed circle
        for (let i = 0; i < 4; i++) {
          const frac = (t * 0.8 + i * 0.25) % 1; // a 1.25s inward trip, staggered
          const rr = WR * (1 - frac);
          if (rr < R) continue; // once past the limb the star owns the frame
          const a = Math.sin(frac * Math.PI) * 0.5 * wv; // born at the edge, gone at the star
          strokeArc(ctx, x, y, rr, 0, TAU, Math.max(1.5, 2.5 * S), '#8fa8ff', a, true);
        }
      }
    } else if (obj === 'thunderbird') { // THE THUNDERBIRD - a wide angular storm bird
      // b45 (AC directive 5: a real object body): the WARDEN is the
      // lightning's maker — two broad pointed wings, a hazard-red diamond
      // body, a hooked beak, and a lightning FORK at the tail.
      // R59.15 (device): "the warden in the tempest is smaller than the
      // player! Not imposing at all." Two failures stacked: the solid
      // hazard-red core was 0.85r tall (~37px — about the player's whole
      // 28px body), and the wings were CLOUD GREY — the cumulus' own
      // colour — so the only mass that read as "the boss" was that small
      // diamond. Now the bird's mass IS the read: a much bigger red core
      // (1.36r tall — ~60px, over twice the player), and the wings are the
      // DARK BETWEEN the clouds (storm-dark slate) with a bright electric
      // edge — legible against the dark sky (the edge carries it) and
      // against the bright cumulus (the dark fill carries it).
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      const wing = mixHex((skW && skW.ring) || '#1c2030', (skW && skW.spore) || '#8a92a8', 0.3); // the dark between the clouds
      const wingEdge = mixHex((skW && skW.spore) || '#8a92a8', '#ffffff', 0.5); // the electric edge
      const flap = Math.sin(t * 2.2) * 0.18; // slow, heavy wing beat
      for (const off of [-1, 1]) {
        // R46 (AC b45: "one wing" — a real bug): the wing points multiply
        // by `off * ... * f`, so f must NOT carry the sign — `off * (1+..)`
        // squared the sign and both wings drew on the SAME side, stacked.
        const f = 1 + flap * 2;
        const pts = [
          [r * 0.55, off * r * 0.3],
          [r * 0.15, off * r * 1.15 * f],
          [-r * 0.3, off * r * 1.7 * f],    // the pointed tip (shorter, fatter)
          [-r * 0.65, off * r * 1.4 * f],   // the stepped trailing edge
          [-r * 0.95, off * r * 1.55 * f],
          [-r * 0.85, off * r * 0.6 * f],
          [-r * 0.5, off * r * 0.38],
        ];
        fillPoly(ctx, pts, wing, 0.95);
        strokePoly(ctx, pts, Math.max(1, 2.5 * S), wingEdge, 0.9);
      }
      const body = [[r * 1.15, 0], [r * 0.3, r * 0.68], [-r * 0.9, r * 0.5], [-r * 1.45, 0], [-r * 0.9, -r * 0.5], [r * 0.3, -r * 0.68]];
      fillPoly(ctx, body, bodyC); strokePoly(ctx, body, Math.max(1, 2.5 * S), edgeC);
      // the hooked beak toward +x
      fillPoly(ctx, [[r * 1.15, r * 0.04], [r * 2.0, r * 0.26], [r * 1.8, r * 0.6], [r * 1.25, r * 0.42]], light, 0.95);
      // the lightning fork at the tail (jagged 3-seg, bright, additive)
      const fz = 0.55 + 0.45 * Math.abs(Math.sin(t * 5 + ang));
      ctx.globalCompositeOperation = 'lighter';
      line(ctx, -r * 1.45, 0, -r * 2.1, r * 0.35, Math.max(1, 2.5 * S), '#e8f2ff', 0.7 * fz, true);
      line(ctx, -r * 2.1, r * 0.35, -r * 2.85, r * 0.05, Math.max(1, 2 * S), '#e8f2ff', 0.6 * fz, true);
      line(ctx, -r * 2.1, r * 0.35, -r * 2.75, r * 1.0, Math.max(1, 2 * S), '#e8f2ff', 0.6 * fz, true);
      ctx.globalCompositeOperation = 'source-over';
      corePx(ctx, r * 0.55, 0, r * 0.2, '#ffffff', 0.95);
      ctx.restore();
    } else if (obj === 'heron') { // THE HERON — a museum-diorama SIDE PROFILE
      // R46 FE gate: v1's two-segment stick neck + disc body read "bird
      // stick figure," and the full-body rotate(ang) TUMBLED the profile.
      // Now a fixed side profile, flipped (never rotated) to face the
      // player: a real S-neck, an elongated body, a needle beak, stilt
      // legs — tall as the staging ring. The red hazard code stays on the
      // universal ring + telegraph.
      // b59.124 (player, device: "make stork twice as big"): draw-only
      // ×2 — the R59.15 thunderbird precedent (a boss's PLACE in the
      // bog is a draw call, not a balance change): the hitbox/HP/speed
      // are untouched, the bog just gets a much bigger bird.
      ctx.save(); ctx.translate(x, y);
      ctx.scale(Math.cos(ang) < 0 ? -1 : 1, 1); // face the player, don't tumble — the ×2 moved to the sim (b59.140 tune.rScale, 1:1), pixels unchanged
      const hb = (skW && skW.spore) || '#b9bec9'; // R59.21: the heron is PALE GRAY (the old moss-brown fallback wore the bog's own value band)
      const hbEdge = mixHex(hb, '#000000', 0.4);
      const hbLight = mixHex(hb, '#ffffff', 0.35);
      const sway = Math.sin(t * 1.4) * 0.05 * r;
      // the stilt legs: thin, a backward knee, the rear leg lifted mid-stride
      for (const [hip, lift] of [[0.30, 0], [-0.12, r * 0.30]]) {
        const kx = hip * r + r * 0.14, ky = r * 0.88 - lift * 0.4;
        line(ctx, hip * r, r * 0.22, kx, ky, Math.max(1, 1.4 * S), hb, 0.95);
        line(ctx, kx, ky, hip * r - r * 0.10, r * 1.62 - lift, Math.max(1, 1.2 * S), hb, 0.95);
      }
      // the body: an elongated teardrop, the tail raised at the back
      const body = [[r * 0.62, -r * 0.08], [r * 0.18, -r * 0.52], [-r * 0.72, -r * 0.42],
        [-r * 1.45, -r * 0.10], [-r * 0.70, r * 0.16], [r * 0.10, r * 0.48]];
      fillPoly(ctx, body, hb); strokePoly(ctx, body, Math.max(1, 2 * S), hbEdge, 0.9);
      line(ctx, -r * 0.5, -r * 0.12, r * 0.35, -r * 0.05, Math.max(0.8, 1.6 * S), hbEdge, 0.6); // the wing fold
      // the S-neck: chest → up-forward → back → up-forward to the head
      const nX = [0.52, 0.62, 0.28, 0.46], nY = [-0.15, -0.72, -1.12, -1.42];
      const hy = nY[3] * r + sway;
      line(ctx, nX[0] * r, nY[0] * r, nX[1] * r, nY[1] * r, Math.max(1.5, 2.6 * S), hb, 0.95);
      line(ctx, nX[1] * r, nY[1] * r, nX[2] * r, nY[2] * r, Math.max(1.4, 2.3 * S), hb, 0.95);
      line(ctx, nX[2] * r, nY[2] * r, nX[3] * r, hy, Math.max(1.2, 2.0 * S), hb, 0.95);
      // the small head + the needle beak, down-forward
      const hdx = nX[3] * r + sway;
      fillPoly(ctx, discPts(hdx, hy, r * 0.17), hb);
      strokePoly(ctx, discPts(hdx, hy, r * 0.17), Math.max(0.75, 1.3 * S), hbEdge, 0.9);
      fillPoly(ctx, [[hdx + r * 0.10, hy - r * 0.05], [hdx + r * 1.15, hy + r * 0.30], [hdx + r * 0.08, hy + r * 0.14]], hbLight, 0.95);
      corePx(ctx, hdx + r * 0.05, hy - r * 0.06, r * 0.05, '#ffffff', 0.9);
      ctx.restore();
    } else if (obj === 'gemCore') { // THE GEM CORE — a big faceted diamond cut, slowly rotating
      // the gem's body stays hazard-red (the Warden grammar); the FACETS are
      // the identity — five panels, each a different value of the gem red,
      // each shimmering on its own phase.
      const rot = t * 0.35;
      const P = (lx, ly) => {
        const ca = Math.cos(rot), sa = Math.sin(rot);
        return [x + lx * r * ca - ly * r * sa, y + lx * r * sa + ly * r * ca];
      };
      // R59.21 (N.2 gate): 1.5× the player's perceived size — the kite
      // grows 1.15 → 1.24r at its apex (×1.08 all around).
      const OUT = [[0, -1.24], [1.03, -0.38], [0.65, 1.03], [-0.65, 1.03], [-1.03, -0.38]]; // the kite
      const pts = OUT.map(([lx, ly]) => P(lx, ly));
      fillPoly(ctx, pts, bodyC);
      strokePoly(ctx, pts, Math.max(1, 2.5 * S), edgeC);
      const sp = (skW && skW.spore) || '#ff7868';
      for (let i = 0; i < 5; i++) {
        const shimmer = 0.22 + 0.2 * Math.sin(t * 1.8 + i * 1.25);
        const c = i % 2 ? mixHex(sp, '#ffffff', 0.3) : mixHex(sp, '#000000', 0.12);
        fillPoly(ctx, [P(OUT[i][0], OUT[i][1]), P(OUT[(i + 1) % 5][0], OUT[(i + 1) % 5][1]), P(0, 0)], c, shimmer);
      }
      for (let i = 0; i < 5; i++) {
        const [ax, ay] = P(OUT[i][0], OUT[i][1]);
        line(ctx, ax, ay, x, y, Math.max(0.75, 1.2 * S), edgeC, 0.7);
      }
      corePx(ctx, x, y, r * 0.28 * (0.85 + 0.25 * Math.sin(t * 2.4)), '#ffffff', 0.95); // the gem's heart
    } else if (obj === 'pillarMachine') { // THE PILLAR MACHINE — a big industrial press
      // the campaign's only BOXY Warden — machinery, not a creature: a
      // rectangular column, a glowing core window, a PISTON ROD, and a
      // hazard-red head that thuds toward the player with two clamp arms.
      // R46 AC fold: the two hydraulic stubs read as LEGS (a machine with
      // legs) — killed. The head was wider than tall on the roster (it
      // faces down there) — now local-wider so it lands TALLER than wide.
      // +15% size (it was a mid-mob, not a boss).
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      const steel = mixHex((skW && skW.spore) || '#b89860', '#000000', 0.45); // b59.140: the 1.15 moved to the sim (tune.rScale) — the drawn press IS the hitbox (1:1), pixels unchanged
      const steelHi = mixHex((skW && skW.spore) || '#b89860', '#ffffff', 0.25);
      const press = Math.abs(Math.sin(t * 1.1)); // the piston's thud cycle
      const col = roundedRectPts(-r * 0.45, 0, r * 0.9, r * 2.3, r * 0.12);
      fillPoly(ctx, col, steel); strokePoly(ctx, col, Math.max(1, 2.4 * S), edgeC);
      for (const [ox, oy] of [[-0.38, -0.85], [0.38, -0.85], [-0.38, 0.55], [0.38, 0.55]])
        corePx(ctx, ox * r, oy * r, r * 0.06, steelHi, 0.8);
      // the glowing core window
      const win = roundedRectPts(-r * 0.45, -r * 0.15, r * 0.5, r * 0.5, r * 0.08);
      fillPoly(ctx, win, (skW && skW.void) || '#100e0c');
      strokePoly(ctx, win, Math.max(0.75, 1.4 * S), edgeC, 0.9);
      corePx(ctx, -r * 0.45, -r * 0.15, r * 0.16 * (0.8 + 0.3 * Math.sin(t * 3)), (skW && skW.spore) || '#b89860', 0.95);
      // the head + the piston rod that connects (the press, made visible)
      const hx2 = r * (1.05 + 0.3 * press);
      line(ctx, 0, 0, hx2, 0, Math.max(2, 4.5 * S), steel, 0.95);
      const head = roundedRectPts(hx2, 0, r * 1.15, r * 0.55, r * 0.1); // local-wider = screen-taller
      fillPoly(ctx, head, bodyC); strokePoly(ctx, head, Math.max(1, 2.2 * S), edgeC);
      for (const off of [-1, 1]) { // the clamp arms: out, then the pincer closes with the thud
        line(ctx, hx2 + r * 0.45, off * r * 0.25, hx2 + r * 0.95, off * r * 0.55, Math.max(1.5, 3 * S), bodyC, 0.95);
        line(ctx, hx2 + r * 0.95, off * r * 0.55, hx2 + r * 0.95, off * r * (0.55 - 0.3 * press), Math.max(1.5, 3 * S), bodyC, 0.95);
      }
      corePx(ctx, hx2, 0, r * 0.14, '#ffffff', 0.85);
      ctx.restore();
    } else if (obj === 'nib') { // THE NIB — a giant fountain-pen nib (inkwell v2)
      // R46 FE gate: the spiked orb read "a sun" on the study's brown fog.
      // Now the study's eraser: a hazard-red nib — the Warden grammar (the
      // body lerps white-hot on the charge; the dark ring edge is the
      // constant tell). The nib is mirror-symmetric about its axis, so the
      // facing rotate is safe (no tumble). Slit + breather hole are the
      // identity; the hole is PAPER showing through (the world's light).
      const paper = (skW && skW.spore) || '#e8dfc8';
      const ink = (skW && skW.ring) || '#16121c';
      // R46 FE fold: the universal charge lerp (red → #ffd7d7 pink) put the
      // nib at LOW contrast on the campaign's brightest ground — a threat
      // that reads decorative mid-charge. The boss stands in its own INK
      // POOL: a dark stain on the page (grows with the charge) that keeps
      // the body full-contrast at every charge stage. Screen-space, static
      // irregularity (sin-harmonics, so it never flickers), drawn BELOW.
      const pr = r * (2.0 + 0.55 * tele);
      ctx.beginPath();
      for (let k = 0; k <= 10; k++) {
        const a2 = (k / 10) * TAU;
        const rr = pr * (0.88 + 0.16 * Math.sin(a2 * 3 + 1.7) + 0.06 * Math.sin(a2 * 5 + 0.4));
        const px2 = x + Math.cos(a2) * rr, py2 = y + Math.sin(a2) * rr * 0.9;
        if (k === 0) ctx.moveTo(px2, py2); else ctx.lineTo(px2, py2);
      }
      ctx.closePath(); ctx.globalAlpha = 0.92; ctx.fillStyle = ink; ctx.fill(); ctx.globalAlpha = 1;
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang + Math.sin(t * 1.3) * 0.08);
      const pts = [
        [r * 1.9, 0],            // the tip
        [r * 0.75, r * 0.52],
        [-r * 0.55, r * 0.78],
        [-r * 1.15, r * 0.42],
        [-r * 1.3, 0],            // the flat back (the feed)
        [-r * 1.15, -r * 0.42],
        [-r * 0.55, -r * 0.78],
        [r * 0.75, -r * 0.52],
      ];
      fillPoly(ctx, pts, bodyC); strokePoly(ctx, pts, Math.max(1, 2.5 * S), edgeC);
      line(ctx, r * 1.85, 0, r * 0.42, 0, Math.max(1, 2 * S), ink, 0.9); // the slit
      fillPoly(ctx, discPts(r * 0.3, 0, r * 0.19), paper, 0.95);          // the breather hole
      strokePoly(ctx, discPts(r * 0.3, 0, r * 0.19), Math.max(0.75, 1.2 * S), ink, 0.9);
      for (const off of [-1, 1]) // the shoulder vents
        line(ctx, -r * 0.72, off * r * 0.2, -r * 0.25, off * r * 0.34, Math.max(0.8, 1.4 * S), ink, 0.7);
      // the ink drip at the tip, swelling and falling
      const drip = (t * 0.5) % 1;
      fillPoly(ctx, discPts(r * 2.1, r * 0.12 + drip * r * 0.5, r * (0.1 + 0.1 * drip)), ink, 0.9 * (1 - drip * 0.5));
      corePx(ctx, r * 0.85, 0, r * 0.14, '#ffffff', 0.9);
      ctx.restore();
    } else if (obj === 'neonRing') { // THE EYE — the neon cave's boss
      // R48 PLAYER CALL (device, the decisive reading): the R46 open-tube
      // ring read "a big letter C with two blue balls and a random red
      // tail" — the 34° gap + electrode caps broke the silhouette into
      // parts, not an object. The cave's boss is the EYE in the dark: a
      // CLOSED red tube ring (the iris), a white-hot flickering pupil,
      // and three thin iris ticks so the slow spin is visible on a plain
      // circle. Same material as before (red tube, white core line,
      // neon-sign flicker) — now it reads as one thing at a glance.
      const rot = t * 0.3;
      ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
      const R = r * 1.25;
      ctx.globalCompositeOperation = 'lighter';
      strokeArc(ctx, 0, 0, R, 0, TAU, r * 0.62, bodyC, 0.25, true); // the halo
      ctx.globalCompositeOperation = 'source-over';
      strokeArc(ctx, 0, 0, R, 0, TAU, r * 0.42, bodyC, 0.95, false); // the tube
      strokeArc(ctx, 0, 0, R, 0, TAU, r * 0.16, light, 0.9, false);  // the white core line
      for (let i = 0; i < 3; i++) { // iris ticks: the spin reads
        const a = (i / 3) * TAU;
        line(ctx, Math.cos(a) * R * 0.48, Math.sin(a) * R * 0.48,
             Math.cos(a) * R * 0.82, Math.sin(a) * R * 0.82,
             Math.max(0.8, 1.2 * S), edgeC, 0.5);
      }
      const flick = 0.55 + 0.45 * Math.sin(t * 7.3) * Math.sin(t * 3.1); // the sign flicker
      corePx(ctx, 0, 0, r * 0.34 * (0.7 + 0.3 * flick), '#ffffff', 0.5 + 0.4 * flick); // the pupil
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
    // LOW HEALTH is below 25% (b57 device call: "25% should be classed as
    // low health instead of 10"). Red border effects are RESERVED for this —
    // the Warden pre-warning's red edge bands were removed the same call, so
    // a red edge in this game now means exactly one thing: you are about to
    // die. Not while absent (R37 QA M2): the shatter leaves hp ≤ 0 for 4s,
    // and the red death-pulse is exactly the "about to die" language the
    // shatter moment ("you shatter, not die") exists to replace.
    if (g.mode === 'playing' && g.player.absentT <= 0 && frac < 0.25) {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 300);
      const a = (0.25 - frac) * (0.4 + 0.6 * pulse) * 1.44; // 1.44 = the old 0.4-scale peak, kept
      const grad = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.7);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, `rgba(255,34,68,${a})`);
      ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    }
    // The BORDER itself shades red — four linear edge bands (the Warden
    // pre-warning's old language, now exclusive to low health): a pulse that
    // BUILDS from 25% down to 0, faster and brighter as you empty. The
    // circular HP ring is gone, so the border is the "about to die" signal.
    if (g.mode === 'playing' && g.player.absentT <= 0 && frac < 0.25) {
      const u = 1 - frac / 0.25; // 0 at 25% → 1 at 0%
      const pulse = 0.55 + 0.45 * Math.sin(this.bgTime * (3 + 5 * u));
      const wa = (0.12 + 0.30 * u) * pulse;
      const band = Math.min(W, H) * 0.26;
      const eg = (x0, y0, x1, y1) => {
        const gr = ctx.createLinearGradient(x0, y0, x1, y1);
        gr.addColorStop(0, `rgba(255,82,82,${wa.toFixed(3)})`);
        gr.addColorStop(1, 'rgba(255,82,82,0)');
        return gr;
      };
      ctx.fillStyle = eg(0, 0, band, 0);            ctx.fillRect(0, 0, band, H);       // left
      ctx.fillStyle = eg(W, 0, W - band, 0);        ctx.fillRect(W - band, 0, band, H); // right
      ctx.fillStyle = eg(0, 0, 0, band);            ctx.fillRect(0, 0, W, band);         // top
      ctx.fillStyle = eg(0, H, 0, H - band);        ctx.fillRect(0, H - band, W, band);  // bottom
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
export { SKINS, NEON_SKIN, BEATS, makeTiles, BG_MOTES };
