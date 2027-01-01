// audio.js — DEEP DIMENSIONS procedural audio (GLOWWORM through R55). Web Audio API only: zero assets, zero deps.
// Safe to import in Node (headless tests): no AudioContext => every method no-ops.
//
// R55 PLAYER FEEDBACK: the old bed was "literally one single note every 10
// seconds, too spread out and random sounding." The fix, in the player's own
// terms — keep the minimalist ambient, tighten the density, remove the
// randomness, modulate by theme, Warden on = more dramatic/higher tempo:
//   1. Every world has a musical identity (MUSIC_THEMES): root, mode, pad
//      timbre, tempo, brightness. The pad chord is BUILT from the theme, and
//      setTheme() glides it to the new world's key on descent.
//   2. No coin flips: a 16-step sequencer plays SEEDED patterns (buildBar is
//      a pure function of world+tier+bar — deterministic per world, re-seeded
//      every 4 bars so it varies without ever sounding random).
//   3. Density has tiers (calm/active/intense): more pulse steps, more
//      pluck steps, faster tempo as the run deepens.
//   4. Warden on = the DRIVE: tempo ×1.3, pulse on every 4 steps, staccato
//      plucks with a tension-crunch note before the downbeat, a sub layer.

// ---------------------------------------------------------------------------
// Pure music data + pattern builders (headless-testable; Case P asserts them)
// ---------------------------------------------------------------------------

// World → musical identity. root in Hz (low: it leaves the mid band to SFX);
// scale = semitone offsets; third = the pad's colour note (m/M/none→7th);
// bright = the pad filter's base opening (dark worlds stay dark).
// R59 (device): "the music in different themes still seems very similar" —
// the scale color was the ONLY identity axis (same step-walk process, same
// sine/triangle plucks, same 2400Hz filter). Now each world owns five more
// audible axes: `walk` (the character of its melodic steps — how the tune
// moves: bouncy, crawling, twitchy, stamped), a pluck WAVEFORM per world's
// material (neon buzzes like a sign, circuit/mecha/candy/microbe bite like
// square, storm drives on sawtooth), the pluck FILTER coloured by the
// world's own `bright`, `oct` (the melody's REGISTER — the deep family
// ocean/swamp at ×3, abyss at ×4 (b59.73: its E1 root put a sine base at
// 123 Hz, under the phone floor), the high family microbe/crystal/
// starlight/candy/pantry at ×4; b59.72: the deeps were ×2, which put the
// melody IN the bass pluck's band — masked and on the phone's floor),
// and `pluckDur`+`echo` (the
// note's LENGTH and how cavernous
// the world rings: ice rings long with a wide echo, inkwell drips short and
// dry, space drifts long and far). The composition machinery (form,
// cadences, determinism) is untouched — only the vocabulary per world changes.
// R59.3 (device): "the music change per theme is too subtle — I want a
// change of timbre": oct/pluckDur/echo are new this round; every world's
// pluck now has its own voice, not just its own key.
export const MUSIC_THEMES = {
  neon:      { root: 55,     scale: [0, 3, 5, 7, 10],            third: 'm',  pad: 'sine',     pluck: 'sawtooth', bpm: 72, bright: 420, walk: [-2, -1, 1, 1, 2, -1], pluckDur: 0.8, echo: 0.3 }, // R59.3: the neon sign BUZZES (saw), not a warm pluck
  ember:     { root: 49,     scale: [0, 3, 5, 7, 10],            third: 'm',  pad: 'triangle', pluck: 'triangle', bpm: 76, bright: 380, walk: [-2, 1, 1, 2, -1, 2], pluckDur: 1.1, echo: 0.4 }, // R58.8 FE variety: G1 — its OWN key; embers smolder on (long, warm)
  frost:     { root: 73.42,  scale: [0, 2, 3, 5, 7, 9, 10],      third: 'm',  pad: 'sine',     pluck: 'sine',     bpm: 68, bright: 620, walk: [-1, -1, 1, -2], pluckDur: 1.3, echo: 0.6 }, // D2 dorian: cold rings, wide echo
  abyss:     { root: 41.2,   scale: [0, 1, 3, 5, 7, 8, 10],      third: 'm',  pad: 'sine',     pluck: 'sine',     bpm: 62, bright: 300, walk: [-1, 1, -1, -1], pluckDur: 1.2, echo: 0.5, oct: 4 }, // E1 phrygian: the melody crawls deep — b59.72: at ×2 it sat IN the bass's band (masked); b59.73 (player: "adjust all levels where the pluck is too low, and create a new rule"): at ×3 its SINE base was 123.6 Hz — under the phone floor (150 Hz for sines: a pure wave has no harmonics to carry it). ×4 (164.8 Hz) is now the lowest base any world may hold — the b59.73 phone-pluck-floor rule, pinned in smoke Case P
  inkwell:   { root: 65.41,  scale: [0, 2, 3, 5, 7, 8, 10],      third: 'm',  pad: 'sine',     pluck: 'triangle', bpm: 70, bright: 360, walk: [-1, 1, -2, 1], pluckDur: 0.5, echo: 0.3 }, // the drip — short, dry
  candy:     { root: 82.41,  scale: [0, 2, 4, 7, 9],             third: 'M',  pad: 'triangle', pluck: 'square',   bpm: 92, bright: 700, swing: 0.2, walk: [2, 1, -1, 2], pluckDur: 0.8, echo: 0.4, oct: 4, pluckVol: 0.7 }, // E2 major penta: bouncy toy square, up high — b59.117 (device: "bring down pluck instrument volume to 70%"): the SQUARE is the brighest pluck in the set (no low fundamental to soften it) at a high bright — the candy floor presses; 0.7 brings it under the other toy timbres
  starlight: { root: 98,     scale: [0, 2, 4, 6, 7, 9, 11],      third: 'M',  pad: 'sine',     pluck: 'sine',     bpm: 74, bright: 640, swing: 0.15, walk: [2, 1, 2, -1], pluckDur: 1.0, echo: 0.7, oct: 4 }, // G2 lydian: floating up, far echo
  circuit:   { root: 110,    scale: [0, 3, 5, 6, 10],            third: null, pad: 'triangle', pluck: 'square',   bpm: 88, bright: 760, walk: [1, -1, 1, 2], pluckDur: 0.55, echo: 0 }, // A2 + flat6: wired, chromatic, crisp — no cavern
  ocean:     { root: 61.74,  scale: [0, 2, 3, 5, 7, 9, 10],      third: 'm',  pad: 'sine',     pluck: 'sine',     bpm: 66, bright: 520, walk: [-1, 1, -1, 2], pluckDur: 1.3, echo: 0.6, oct: 3 }, // B1 dorian: the slow swell, down deep — b59.72 (device: "in the shark theme I don't hear the pluck"): at ×2 the melody (123–224 Hz) was the SAME band as the bass pluck (root×2, ~6× its gain) — masked; at ×3 (185–337 Hz) it sits a fifth above the bass, the way every healthy world does
  garden:    { root: 87.31,  scale: [0, 2, 4, 5, 7, 9, 11],      third: 'M',  pad: 'sine',     pluck: 'triangle', bpm: 80, bright: 560, walk: [1, 2, -1, 1], pluckDur: 0.9, echo: 0.4 }, // F2 major: wandering
  myth:      { root: 55,     scale: [0, 2, 3, 5, 7, 8, 11],      third: 'm',  pad: 'sine',     pluck: 'sine',     bpm: 64, bright: 340, walk: [2, -1, 1, -2], pluckDur: 1.2, echo: 0.5 }, // A1 harmonic: stately, long notes
  pantry:    { root: 73.42,  scale: [0, 2, 4, 7, 9],             third: 'M',  pad: 'triangle', pluck: 'triangle', bpm: 84, bright: 580, walk: [1, -1, 1, 2], pluckDur: 0.6, echo: 0.3, oct: 4 }, // the quick skitter, up high
  numbers:   { root: 73.42,  scale: [0, 2, 3, 5, 7, 8, 10],      third: 'm',  pad: 'sine',     pluck: 'sine',     bpm: 78, bright: 460, walk: [1, 1, -1, 2], pluckDur: 0.5, echo: 0.3 }, // systematic — short ticks, like chalk on slate
  desert:    { root: 55,     scale: [0, 1, 4, 5, 7, 8, 10],      third: 'm',  pad: 'sine',     pluck: 'triangle', bpm: 70, bright: 480, walk: [1, -2, 1, -1], pluckDur: 0.8, echo: 0.4 }, // phrygian dominant: the lilt
  microbe:   { root: 130.81, scale: [0, 2, 3, 5, 7, 8, 10],      third: 'm',  pad: 'triangle', pluck: 'square',   bpm: 86, bright: 680, walk: [1, -1, 2, -2], pluckDur: 0.5, echo: 0.2, oct: 4 }, // C3: tiny square blips up high
  space:     { root: 41.2,   scale: [0, 2, 4, 6, 8, 10],         third: null, pad: 'sine',     pluck: 'sine',     bpm: 60, bright: 380, walk: [2, 2, -1, -2], pluckDur: 1.4, echo: 0.7 }, // E1 whole-tone: adrift, the farthest echo
  storm:     { root: 55,     scale: [0, 2, 3, 5, 7, 8, 10],      third: 'm',  pad: 'triangle', pluck: 'sawtooth', bpm: 92, bright: 600, swing: 0.2, walk: [2, 1, 1, -1], pluckDur: 0.7, echo: 0.3 }, // driving sawtooth (92: the boss drive ×1.5 must stay under the 140 tempo ceiling)
  swamp:     { root: 58.27,  scale: [0, 2, 3, 5, 7, 9, 10],      third: 'm',  pad: 'sine',     pluck: 'sine',     bpm: 64, bright: 340, swing: 0.3, walk: [-1, -1, 1, -2], pluckDur: 1.5, echo: 0.6, oct: 3 }, // Bb1 dorian: lazy sludge, the lowest slowest notes — b59.72: same masking fix as ocean/abyss (×2 sat in the bass's band; ×3 a fifth above it)
  crystal:   { root: 87.31,  scale: [0, 2, 4, 6, 7, 9, 11],      third: 'M',  pad: 'sine',     pluck: 'sine',     bpm: 72, bright: 720, walk: [2, 1, 2, -1], pluckDur: 1.2, echo: 0.8, oct: 4 }, // F2 lydian: high shimmer, the longest echo
  mecha:     { root: 36.71,  scale: [0, 3, 5, 7, 10],            third: 'm',  pad: 'triangle', pluck: 'square',   bpm: 82, bright: 420, walk: [1, 2, -2, 1], pluckDur: 0.6, echo: 0 }, // D1: the foundry's iron stamped — dry, no cavern
  // b59.174 (player: "fade to surface scene with nice music playing"): the
  // FINALE is not a world — it is the OUTSIDE. C major (the warmest key in
  // the set's usage), bell sine plucks at a slow 60, the longest echo
  // family (open air, no cavern), a RISING walk (the way out is up).
  // oct 3: the melody base (G3, 196 Hz) sits a fifth above the bass pluck
  // (root×2, C3, 130.8) — the register contract — and clears the 150 Hz
  // phone floor for sine plucks (pinned in smoke Case P).
  surface:   { root: 65.41,  scale: [0, 2, 4, 5, 7, 9, 11],      third: 'M',  pad: 'sine',     pluck: 'sine',     bpm: 60, bright: 620, walk: [1, 2, -1, 2], pluckDur: 1.4, echo: 0.7, oct: 3 },
};

// Intensity tiers: how the 16-step bar is filled. calm ≈ 1 pluck/bar
// (the old bed averaged 1 per ~6s); intense ≈ 2/bar + full pulse grid.
const TIERS = {
  // b57 (device): "still sparse, disconnect notes" — the calm tier was 4
  // plucks per ~3.3s bar scattered across the bar (isolated beeps with
  // silences between). Denser now (6/8/10) and buildBar pairs the plucks
  // into legato phrases so the notes CONNECT instead of floating free.
  calm:    { plucks: 6, pulse: [0, 8],        bpmMul: 1.0 },
  active:  { plucks: 8, pulse: [0, 6, 8, 14], bpmMul: 1.08 },
  intense: { plucks: 10, pulse: [0, 4, 8, 12], bpmMul: 1.16 },
  // R59 (device): "I don't really notice any change in music tempo between
  // the warden and none-warden states" — the old 1.3 sat only 12% above
  // intense's 1.16, and the bed was DIMMED 25% at the same moment. Now the
  // drive is a real gear change: 1.5 (≈34% above intense) at full level.
  // R59.3 (device, still): "didn't feel any tempo shift at the warden" —
  // the tempo WAS jumping (×1.5) but the boss pulse was the SAME quarter
  // grid as intense, and the filter was darkened 300Hz at the moment of the
  // jump, so the ear heard "darker and a little faster", not a gear change.
  // The pulse doubles to EIGHTHS here (the felt tempo change: twice as many
  // hits in the same bar) and _filterTarget brightens instead of darkening.
  boss:    { plucks: 6, pulse: [0, 2, 4, 6, 8, 10, 12, 14], bpmMul: 1.5, staccato: true }, // the Warden drive
};

// Deterministic seeding: FNV-1a string hash + mulberry32 PRNG.
export function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One 16-step bar for (world, tier, barNo). PURE — the same inputs give the
// same bar, so a world's music is a fixed composition with 4-bar variation,
// never a coin flip. pluck[step] = scale-degree or null (rest).
// R58.4: hand-placed rhythm grids per tier. No clumps, no gap > 4 steps —
// the old "random step + 65% pair" placement is exactly what read as
// "a run of 3 quick notes, a sparse gap, 3-4 more random notes".
// R59.3 (device): "the plucks are still a bit sparse and quiet in general" —
// the grids densify a step at every tier (calm 6→8, active 8→10, intense
// 10→12; the boss melody stays sparse on purpose — its drive now lives in
// the pulse, the bass and the hats, not in the melody).
const RHYTHMS = {
  calm:    [[0, 2, 4, 6, 8, 10, 12, 14], [0, 3, 5, 7, 8, 11, 12, 14], [0, 2, 5, 7, 9, 10, 12, 15]],
  active:  [[0, 2, 4, 6, 8, 9, 10, 12, 13, 14], [0, 2, 3, 5, 6, 8, 10, 12, 14, 15], [0, 1, 2, 4, 6, 8, 10, 11, 12, 14]],
  intense: [[0, 1, 2, 4, 5, 6, 8, 10, 11, 12, 14, 15], [0, 2, 3, 4, 6, 7, 8, 10, 12, 13, 14, 15], [0, 1, 3, 4, 6, 7, 9, 10, 12, 13, 14, 15]],
  boss:    [[0, 4, 6, 8, 12, 14]],
};

// The scale degree nearest `semi` (semitones) — the "fifth-ish" /
// "fourth-ish" landing for scales that lack a literal one (whole-tone,
// the flat-6th worlds).
function degNear(scale, semi) {
  let best = 0, bd = 99;
  for (let i = 0; i < scale.length; i++) {
    const d = Math.abs(scale[i] - semi) % 12;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

export function buildBar(worldKey, tier, barNo = 0, variant = 0, dens = 0) {
  const th = MUSIC_THEMES[worldKey] || MUSIC_THEMES.neon;
  const T = TIERS[tier] || TIERS.calm;
  // R58.5 player call (device): "one fixed run of notes over and over,
  // very boring, not very procedural". R58.6 (device): "I would like the
  // music constantly regenerating on the fly" — it is now: the melody is
  // RE-ROLLED at every phrase boundary (every 8 bars, ~20-25s) from the
  // world's musical language — same scale, same rhythm pocket, same
  // A/B form, same cadences; only the notes are new. Phrase-level is the
  // musical floor: re-rolling every bar is the b57 "random notes" failure
  // (the ear needs ~8 bars to lock onto a phrase — an improviser works in
  // phrases, not bar-by-bar). Generation cost is a dozen PRNG calls into
  // a 16-element array — nothing the sequencer notices. The RHYTHM grids
  // are seeded separately so the world's pocket is its identity across
  // phrases. variant (picked per descent) salts the stream: each visit
  // starts a different phrase-sequence. Determinism preserved: pure in
  // (world, tier, bar, var) — the phrase number is derived from barNo.
  const phrase = (barNo >>> 3); // floor(barNo / 8): the 8-bar phrase index
  const gridRng = mulberry32(hashSeed(worldKey + ':' + tier + ':g'));
  const rng = mulberry32(hashSeed(worldKey + ':' + tier + ':v' + (variant >>> 0) + ':p' + phrase));
  const nDeg = th.scale.length;
  // b59.39: the swarm's density — a thick field (the host passes dens=1
  // at 24+ live enemies) thickens the melody: the rhythm grid comes from
  // the NEXT tier's pocket (calm→active→intense; boss stays its drive —
  // the Warden's fight is tuned, not crowded). Same grid seed, so the
  // world's pocket holds; only the note count grows.
  const DENS_NEXT = { calm: 'active', active: 'intense' };
  const grids = (dens && DENS_NEXT[tier]) ? (RHYTHMS[DENS_NEXT[tier]] || RHYTHMS.calm) : (RHYTHMS[tier] || RHYTHMS.calm);
  const iA = (gridRng() * grids.length) | 0;
  const iB = (iA + 1 + ((gridRng() * (grids.length - 1)) | 0)) % grids.length; // B gets a DIFFERENT grid
  const stepsA = grids[iA], stepsB = grids[iB];
  // R59: the world's own melodic character (MUSIC_THEMES.walk) — how the
  // tune MOVES is part of the identity, not just the key. Small integer
  // steps mod the scale stay in-key by construction.
  const STEP = th.walk || [-2, -1, -1, 1, 1, 2];
  // R58.5 player call: "modulate the rhythm a bit — different note
  // lengths". makeMotif now returns degrees AND a duration multiplier per
  // note: the section opener is long (it anchors), the middle walks at
  // ~0.85-1.15x (small seeded swing), the landing is the longest of all
  // (the cadence RINGS into the next section). dur[step] rides the bar
  // out to the sequencer; the boss's staccato crunch ignores it.
  const makeMotif = (n, endDeg) => {
    let deg = (rng() * nDeg) | 0;
    const m = new Array(n), d = new Array(n);
    for (let i = 0; i < n; i++) {
      if (i === n - 1) deg = endDeg; // the section's landing
      else deg = ((deg + STEP[(rng() * STEP.length) | 0]) % nDeg + nDeg) % nDeg;
      m[i] = deg;
      d[i] = i === 0 ? 1.3 : i === n - 1 ? 1.7 : 0.85 + rng() * 0.3;
    }
    return { deg: m, dur: d };
  };
  const A = makeMotif(stepsA.length, 0); // the answer: lands on the root
  const B = makeMotif(stepsB.length, degNear(th.scale, 7)); // the question: lands on the fifth
  // R59.13 (device): "the music lacks structure — each 8 bars should be
  // generated independently, but within each there should be some repeated
  // structures, like the AB stuff." The 8-bar section (new A + new B every
  // 8 bars, above) was ALREADY the independent generation — but the old
  // per-bar "answer/lift" transposed A and B up a scale degree on bars
  // 1/3/5, so the form played A, A+1, B, B+1, A, A+1, B, A: near-repeats
  // the ear can never lock onto. Structure is EXACT repetition: the form
  // A A B B A A B A, A (answer, lands on the root) and B (question, lands
  // on the fifth) each repeating note-for-note.
  const m = (barNo >>> 0) % 8;
  const isB = m === 2 || m === 3 || m === 6;
  const steps = isB ? stepsB : stepsA;
  const motif = isB ? B : A;
  const pluck = new Array(16).fill(null);
  const dur = new Array(16).fill(null);
  for (let i = 0; i < steps.length; i++) {
    pluck[steps[i]] = motif.deg[i];
    dur[steps[i]] = motif.dur[i];
  }
  const pulse = new Array(16).fill(false);
  for (const s of T.pulse) pulse[s] = true;
  if (T.staccato) {
    // the tension-crunch: a note a semitone above the root, one step before
    // the downbeat — the Warden's pulse, musically.
    let best = 0, bd = 99;
    for (let i = 0; i < th.scale.length; i++) {
      const d = Math.abs(th.scale[i] - 1) % 12;
      if (d < bd) { bd = d; best = i; }
    }
    pluck[14] = best;
    pulse[14] = true;
  }
  // b59.70 (player: "more interesting rhythm patterns for the percussion"):
  // the KIT joins the melody's A A B B A A B (fill) form. Three 16-step
  // grids of small ints, same purity/seed discipline as the tune — the
  // pocket is the world's identity across phrases, re-rolled every 8 bars:
  //   kick:  0 off / 1 strong downbeat / 2 weak pulse / 3 syncopated ghost
  //   snare: 0 off / 1 backbeat (beats 2 & 4) / 2 fill-roll hit
  //   hat:   0 off / 1 closed / 2 open
  const drumRng = mulberry32(hashSeed(worldKey + ':' + tier + ':d' + phrase));
  const drKick = new Array(16).fill(0), drSnare = new Array(16).fill(0), drHat = new Array(16).fill(0);
  for (const s of T.pulse) drKick[s] = (s % 4 === 0) ? 1 : 2;
  // the hats: B bars (and a thick swarm) pick up to 8ths; A bars keep the
  // offbeat "tick" (the level the device already trusts).
  const busyHats = tier !== 'boss' && (isB || !!dens) && m !== 7;
  if (busyHats) for (let s = 0; s < 16; s += 2) drHat[s] = 1;
  else for (let s = 2; s < 16; s += 4) drHat[s] = 1;
  // the 8th bar of the phrase: the 16th FILL rolls up the last beat into
  // the downbeat of the freshly re-rolled phrase (the micro-climax every
  // ~20-25s); the open hat on the "and of four" leans into it.
  if (m === 7) {
    for (let s = 12; s < 16; s++) drSnare[s] = 2;
    drHat[14] = 2; drHat[15] = 0;
  }
  // the B bars SYNCOPATE (non-boss): one seeded ghost kick on an offbeat
  // 16th, half the phrases add a second further out. Each world's pocket.
  if (tier !== 'boss' && isB && m !== 7) {
    const G = [3, 7, 11, 15];
    const g1 = G[(drumRng() * 4) | 0];
    if (!drKick[g1]) drKick[g1] = 3;
    if (drumRng() < 0.5) {
      const g2 = G[(drumRng() * 4) | 0];
      if (!drKick[g2]) drKick[g2] = 3;
    }
  }
  if (m !== 7) { drSnare[4] = 1; drSnare[12] = 1; } // the backbeat: beats 2 & 4
  return { pluck, dur, pulse, drums: { kick: drKick, snare: drSnare, hat: drHat }, bpm: th.bpm * T.bpmMul };
}

export class GameAudio {
  constructor() {
    const w = (typeof window !== 'undefined') ? window : null;
    const AC = (w && (w.AudioContext || w.webkitAudioContext)) || null;
    this._ok = !!AC;
    this._AC = AC;
    this._ctx = null;
    this._master = null;
    this._noiseBuf = null;
    this._volume = 0.6; // conservative master level
    this._muted = false;
    this._intensity = 0; // 0..1, host sets it as the run deepens
    this._musicOn = false;
    this._musicWanted = false;
    this._pad = null;
    this._musicGain = null;
    this._seqTimer = null;   // R55: the step sequencer (replaces the old pulse+pluck timers)
    this._themeKey = 'neon'; // R55: the world the music is keyed to
    this._stepIdx = 0;       // 0-15, the step within the 16-step bar
    this._barNo = 0;         // the melodic walk re-seeds every 4 bars
    this._pattern = null;    // buildBar() result: { pluck, pulse, bpm }
    this._lastShoot = -1; // throttle: 'shoot' fires many times/sec, must not buzz
    this._shootLive = 0; // cap concurrent shoot voices
    this._lastPick = -1;  // throttle: a burst of motes mustn't stack into a buzz
    this._pickLive = 0;
    this._lastKill = -1;  // throttle: pierce/seeker/aoe/flare burst-kill in dense fields
    this._killLive = 0;
    this._dimmed = false; // the deep choice's theatrical dark bed (R48: the dim state is gone)
    this._boss = false;   // a Warden is alive: slow heartbeat, plucks held
    this._well = false;   // b59.25 (FE act): THE STAR FALLS — the boss bed is red-shifted
    this._ball = false;   // b59.26 (FE act): THE BALL CLOSES — the current drone is up
    this._ballDrone = null;
    this._lastShockTel = -1; // shockwave telegraph: one per state entry, guarded anyway
    this._lastOverclockTel = -1; // b59.114: the Corrupt Core's own windup voice
    this._lastWhipSwing = -1;    // b59.114: the Tail Whip's swing crack
    this._lastSporeLand = -1;    // b59.114: the bog-spore's landing plop
    this._lastBleedLand = -1;    // b59.114: the ink blot's landing slop
    this._lastCarrierBurst = -1; // b59.114: the carrier cell's burst pop
    this._lastSunsetPool = -1;   // b59.114: the molten pool's formation sizzle
    this._lastEnrage = -1;       // b59.116: the Warden's 80s-mark enrage growl
    this._lastRumble = -1;  // Warden pre-warning rumble: once per window, guarded anyway
    this._pressure = 0; // b59.39: the cave's pressure (0..1) — the act's rhythm envelope
    this._dens = 0;     // b59.39: the swarm's density (0/1) — a thick field thickens the melody
    this._lastSiege = -1; // b59.39: the siege's ground rumble — one per siege, guarded anyway
    this._lastDieClose = -1; // b59.39: the close-death thud — 1.0s floor against a double call
    this._lastOverdrive = -1; // OVERDRIVE-crossing chime (b57 rename): 1.2s floor against threshold flapping
    this._lastShock = -1;    // shockwave boom: one per ring
  }

  // Call from the first user gesture; creates/resumes the context lazily. Repeat-safe.
  unlock() {
    if (!this._ok) return;
    try {
      if (!this._ctx) this._initGraph();
      const c = this._ctx;
      if (c.state === 'suspended') {
        const p = c.resume();
        if (p && p.then) p.then(() => { if (this._musicWanted) this._startBed(); }).catch(() => {});
      }
      if (c.state === 'running' && this._musicWanted) this._startBed();
    } catch (e) { /* a failed unlock must never break the game */ }
  }

  play(name, opt) {
    if (!this._ok) return;
    if (!this._ctx) { this.unlock(); if (!this._ctx) return; } // auto-unlock
    if (this._ctx.state !== 'running') return; // don't queue events on a frozen clock
    const t = this._ctx.currentTime;
    try {
      switch (name) {
        case 'shoot': {
          if (t - this._lastShoot < 0.04 || this._shootLive >= 3) return; // throttled + capped: rapid fire mustn't stack
          this._lastShoot = t;
          this._shootLive++;
          setTimeout(() => { this._shootLive--; }, 100);
          this._tone({ t, type: 'triangle', f0: 2100, f1: 1500, dur: 0.07, gain: 0.05, attack: 0.002 });
          break;
        }
        case 'pick': {
          if (t - this._lastPick < 0.03 || this._pickLive >= 5) return; // throttled: a motes-burst mustn't stack
          this._lastPick = t;
          this._pickLive++;
          setTimeout(() => { this._pickLive--; }, 80);
          // Tiny bright sparkle: fast rising ping + a quiet high ghost.
          this._tone({ t, type: 'sine', f0: 1567, f1: 2093, dur: 0.12, gain: 0.11, attack: 0.003 });
          this._tone({ t: t + 0.05, type: 'sine', f0: 3136, dur: 0.16, gain: 0.04, attack: 0.004 });
          break;
        }
        case 'kill': {
          // Satisfying pop/thock: fast pitch drop + a little noise crack.
          // Throttled + capped like shoot/pick: burst kills (pierce, seeker,
          // aoe chains, the flare) must not stack identical thocks into a buzz.
          if (t - this._lastKill < 0.05 || this._killLive >= 4) return;
          this._lastKill = t;
          this._killLive++;
          setTimeout(() => { this._killLive--; }, 100);
          this._tone({ t, type: 'sine', f0: 190, f1: 70, dur: 0.14, gain: 0.3, attack: 0.002 });
          this._noiseHit({ t, dur: 0.06, gain: 0.11, type: 'highpass', f0: 900, q: 0.7 });
          break;
        }
        case 'taunt': {
          // b59.145 Friend/Taunt Cry: the shout — a rising two-tone cry.
          // Embellishment only: the frame-1 cue is the ring on the friend
          // and the room's heads turning (audio is never the tell).
          this._tone({ t, type: 'square', f0: 340, f1: 720, dur: 0.28, gain: 0.12, attack: 0.01 });
          this._tone({ t: t + 0.09, type: 'triangle', f0: 520, f1: 980, dur: 0.22, gain: 0.08, attack: 0.005 });
          break;
        }
        case 'bossdown':
          // Big warm boom, then an upward chime (A–E–A) for the payoff.
          this._tone({ t, type: 'sine', f0: 110, f1: 32, dur: 1.1, gain: 0.55, attack: 0.01, filterFreq: 420, filterQ: 0.5 });
          this._noiseHit({ t, dur: 0.5, gain: 0.18, type: 'lowpass', f0: 320, f1: 110 });
          [220, 329.63, 440].forEach((f, i) =>
            this._tone({ t: t + 0.18 + i * 0.09, type: 'triangle', f0: f, dur: 0.8, gain: 0.12, attack: 0.01 }));
          break;
        case 'hurt':
          // Low thud with a detuned double hit + short dark noise.
          this._tone({ t, type: 'sine', f0: 130, f1: 46, dur: 0.28, gain: 0.38, attack: 0.003 });
          this._tone({ t, type: 'sine', f0: 126, f1: 44, dur: 0.3, gain: 0.18, attack: 0.003 });
          this._noiseHit({ t, dur: 0.16, gain: 0.16, type: 'lowpass', f0: 420, f1: 140 });
          break;
        case 'dash':
          // Airy whoosh: bandpass noise sweeping up.
          this._noiseHit({ t, dur: 0.3, gain: 0.2, type: 'bandpass', f0: 600, f1: 5200, q: 1.1 });
          this._tone({ t, type: 'sine', f0: 900, f1: 2400, dur: 0.25, gain: 0.04, attack: 0.06 });
          break;
        case 'levelup':
          // Rising 3-note arpeggio in A minor pentatonic (A3–D4–E4).
          [220, 277.18, 329.63].forEach((f, i) =>
            this._tone({ t: t + i * 0.09, type: 'triangle', f0: f, dur: 0.35, gain: 0.15, attack: 0.008 }));
          break;
        case 'overdrive': {
          // b57 (was 'bright'): crossing INTO OVERDRIVE (60+ glow) — the +20%
          // is on. A short warm two-note lift (C5–G5), soft: a reward tick,
          // never a fanfare. 1.2s floor so flapping around 60 can't
          // machine-gun it.
          if (t - this._lastOverdrive < 1.2) return;
          this._lastOverdrive = t;
          this._tone({ t, type: 'triangle', f0: 523.25, dur: 0.22, gain: 0.10, attack: 0.008 });
          this._tone({ t: t + 0.09, type: 'triangle', f0: 783.99, dur: 0.34, gain: 0.10, attack: 0.008 });
          this._tone({ t: t + 0.09, type: 'sine', f0: 1567.98, dur: 0.3, gain: 0.03, attack: 0.01 });
          break;
        }
        case 'ward': {
          // b57 Ward: the shield — light hardening. A soft double-ping two
          // tones up (the snap), quiet: protection is felt, not announced.
          this._tone({ t, type: 'sine', f0: 988, f1: 1175, dur: 0.16, gain: 0.10, attack: 0.003 });
          this._tone({ t: t + 0.07, type: 'sine', f0: 1319, dur: 0.22, gain: 0.06, attack: 0.004 });
          break;
        }
        case 'flare':
          // Burst: a loud pop + high shimmering cascade. Occupies 660-3136Hz so
          // it owns its frame against same-frame 'kill' thocks (70-190Hz) and
          // the 'levelup' arpeggio (220-329Hz) the glow feed often triggers.
          this._tone({ t, type: 'triangle', f0: 660, f1: 1320, dur: 0.35, gain: 0.22, attack: 0.004 });
          this._tone({ t: t + 0.08, type: 'sine', f0: 2093, dur: 0.45, gain: 0.09, attack: 0.004 });
          this._tone({ t: t + 0.16, type: 'sine', f0: 3136, dur: 0.5, gain: 0.04, attack: 0.01 });
          break;
        case 'bomb': {
          // Delayed Fuse (b57): the dash bomb detonates — a deep sub-heavy
          // boom with a noise crack. Throttled: a dash burst must not stack
          // four booms into one wall of sound.
          if (t - this._lastBomb < 0.12 || this._bombLive >= 2) return;
          this._lastBomb = t;
          this._bombLive++;
          setTimeout(() => { this._bombLive--; }, 150);
          this._tone({ t, type: 'sine', f0: 150, f1: 38, dur: 0.5, gain: 0.42, attack: 0.003, filterFreq: 300, filterQ: 0.5 });
          this._noiseHit({ t, dur: 0.3, gain: 0.22, type: 'lowpass', f0: 500, f1: 90 });
          break;
        }
        case 'arc': {
          // Chain Arc (b57): the zap leaps to the next creature — a short
          // electric tick, high so it sits above the kill thocks. Throttled:
          // a dense swarm must not turn the arcs into a buzz.
          if (t - this._lastArc < 0.05 || this._arcLive >= 3) return;
          this._lastArc = t;
          this._arcLive++;
          setTimeout(() => { this._arcLive--; }, 90);
          this._tone({ t, type: 'square', f0: 1900, f1: 420, dur: 0.09, gain: 0.07, attack: 0.001 });
          break;
        }
        case 'deep': {
          // The deep speaks (R37's moment; b59.41 gothic rework, device-
          // corrected): the gift comes from the dark — a floor-drop sub,
          // an A3+C4 MINOR THIRD (the dark interval), a DISTORTED growl
          // (a detuned saw pair — grit, not clean tone; the voice is not
          // a choir, it's a throat), and one dim bell a beat later — a
          // church no one visits. FE b59.41: the interval must sit IN the
          // phone band (220-330Hz, the neon-confirmed range) — 55/65Hz is
          // below the speaker and the event lost its signature. Slow
          // attack, low gains: it is an OFFER, not a state change, and it
          // must sit under the dim bed, not over it.
          this._tone({ t, type: 'sine', f0: 46, f1: 34, dur: 2.4, gain: 0.24, attack: 0.5 }); // the floor drops (headphones/PC)
          this._tone({ t: t + 0.1, type: 'sine', f0: 220, dur: 2.6, gain: 0.07, attack: 0.4 }); // A3
          this._tone({ t: t + 0.1, type: 'sine', f0: 261.63, dur: 2.8, gain: 0.055, attack: 0.45 }); // C4 — the minor third, in the phone band
          // the distortion: two detuned saws, drifting a beat against
          // each other (2Hz wobble) — the grit under the interval
          this._tone({ t, type: 'sawtooth', f0: 110, f1: 104, dur: 2.2, gain: 0.05, attack: 0.4, filterFreq: 420, filterF1: 240, filterQ: 1.2 });
          this._tone({ t: t + 0.05, type: 'sawtooth', f0: 108, f1: 100, dur: 2.2, gain: 0.04, attack: 0.45, filterFreq: 380, filterF1: 220, filterQ: 1.2 });
          this._tone({ t: t + 1.05, type: 'triangle', f0: 523.25, dur: 1.9, gain: 0.032, attack: 0.015 }); // the distant bell
          break;
        }
        case 'descent':
          // Portal acts (R39): stepping through — the floor drops away
          // (a fast sink) and the new world blooms in.
          // The arrival chime sits at 880-1760Hz so it can't muddy a
          // same-frame 'levelup' arpeggio (220-330Hz) — the mote-to-XP
          // conversion on descent can feed a level-up.
          this._tone({ t, type: 'sine', f0: 220, f1: 44, dur: 0.5, gain: 0.2, attack: 0.05 });
          this._noiseHit({ t, dur: 0.4, gain: 0.08, type: 'lowpass', f0: 900, f1: 160 });
          this._tone({ t: t + 0.45, type: 'triangle', f0: 880, dur: 0.6, gain: 0.1, attack: 0.01 });
          this._tone({ t: t + 0.58, type: 'triangle', f0: 1760, dur: 0.7, gain: 0.05, attack: 0.01 });
          break;
        case 'surface':
          // b59.103: the way OUT — the inversion of 'descent'. The descent
          // SINKS (220→44); the surfacing RISES (220→880), and the chime
          // climbs instead of arriving: 880 → 1318.5 → 1760 (a rising
          // fifth, phone-band safe). The run's last beat is a door
          // opening upward — bright, warm, brief.
          this._tone({ t, type: 'sine', f0: 220, f1: 880, dur: 0.6, gain: 0.2, attack: 0.05 });
          this._tone({ t: t + 0.5, type: 'triangle', f0: 880, dur: 0.5, gain: 0.1, attack: 0.01 });
          this._tone({ t: t + 0.62, type: 'triangle', f0: 1318.5, dur: 0.6, gain: 0.09, attack: 0.01 });
          this._tone({ t: t + 0.78, type: 'triangle', f0: 1760, dur: 0.9, gain: 0.07, attack: 0.01 });
          break;
        case 'shatter':
          // Remembered: you break, not die — a high glass burst over the flare
          // pop. Owns the 2.5-5kHz band so it rides the same-frame 'flare'
          // (660-3136Hz) without muddying it.
          this._noiseHit({ t, dur: 0.5, gain: 0.2, type: 'highpass', f0: 2500, q: 0.8 });
          this._tone({ t, type: 'sine', f0: 2400, f1: 420, dur: 0.7, gain: 0.08, attack: 0.004 });
          break;
        // b59.85 (pantry): THE FORK — four steel sounds for the cutlery.
        case 'forkTing': {
          // the glint: a high metal ping (the steel surfacing at the rim) —
          // a struck-chime partial pair, fast decay, no warmth (this is
          // COLD steel, not the Warden's body).
          this._tone({ t, type: 'sine', f0: 2350, f1: 2280, dur: 0.55, gain: 0.13, attack: 0.003 });
          this._tone({ t, type: 'sine', f0: 3520, f1: 3400, dur: 0.4, gain: 0.05, attack: 0.003 });
          this._noiseHit({ t, dur: 0.06, gain: 0.06, type: 'highpass', f0: 4000, q: 1 });
          break;
        }
        case 'forkSlide': {
          // the sweep: a long metallic rasp across the table (band-passed
          // grit) under a low struck-steel ring — the sound of a big cold
          // object sliding.
          this._noiseHit({ t, dur: 0.9, gain: 0.1, type: 'bandpass', f0: 900, f1: 500, q: 1.2 });
          this._tone({ t, type: 'triangle', f0: 310, f1: 240, dur: 0.9, gain: 0.07, attack: 0.01 });
          break;
        }
        case 'forkHit': {
          // a shot on the steel: a bright clink (the bullet is spent).
          this._noiseHit({ t, dur: 0.12, gain: 0.12, type: 'highpass', f0: 3200, q: 1 });
          this._tone({ t, type: 'sine', f0: 2900, f1: 2400, dur: 0.25, gain: 0.1, attack: 0.002 });
          break;
        }
        case 'forkClatter': {
          // the stop: the fork Digs in — a low struck-steel thud + a
          // two-note metallic clatter (it's heavy; this should land in the
          // chest on a phone speaker).
          this._tone({ t, type: 'sine', f0: 160, f1: 90, dur: 0.4, gain: 0.22, attack: 0.005 });
          this._tone({ t: t + 0.06, type: 'triangle', f0: 520, f1: 300, dur: 0.35, gain: 0.09, attack: 0.004 });
          this._tone({ t: t + 0.16, type: 'triangle', f0: 660, f1: 380, dur: 0.3, gain: 0.06, attack: 0.004 });
          this._noiseHit({ t, dur: 0.3, gain: 0.08, type: 'lowpass', f0: 700, f1: 200 });
          break;
        }
        // (b59.28: the 'parry' cue is retired with the card — Slipstream
        // rides the 'dash' hit; a speed card that needs no own sound.)
        // (R48: the blind Warden's 'search'/'searchNear' cues are gone with
        // the dim — the Warden sees in every state now.)
        case 'upgrade':
          // Warm two-note chime (G4–D5) with a faint octave shimmer.
          this._tone({ t, type: 'sine', f0: 392, dur: 0.4, gain: 0.14, attack: 0.01 });
          this._tone({ t: t + 0.12, type: 'sine', f0: 587.33, dur: 0.55, gain: 0.14, attack: 0.01 });
          this._tone({ t: t + 0.12, type: 'sine', f0: 1174.66, dur: 0.4, gain: 0.035, attack: 0.01 });
          break;
        // (R39 removed the old 'depth' riser with the 90s-tick depth advance;
        // the descent now plays its own 'descent' voice.)
        case 'wardenRumble': {
          // R47 pre-warning (4s before the Warden's mark): the cave itself
          // starts to hum — a slow rising sub-bed under low gravel. Builds
          // INTO the 'boss' boom that lands at the end of the window.
          if (t - this._lastRumble < 1.0) return;
          this._lastRumble = t;
          this._tone({ t, type: 'sine', f0: 28, f1: 52, dur: 3.6, gain: 0.26, attack: 0.9 });
          this._tone({ t: t + 0.3, type: 'triangle', f0: 31, f1: 58, dur: 3.3, gain: 0.05, attack: 0.9 });
          this._noiseHit({ t, dur: 3.6, gain: 0.03, type: 'lowpass', f0: 60, f1: 240 });
          break;
        }
        case 'boss': {
          const ctx = this._ctx; // deep boom + detuned low growl with slow tremolo
          this._tone({ t, type: 'sine', f0: 60, f1: 26, dur: 0.9, gain: 0.5, attack: 0.01 });
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(0.15, t + 0.18);
          g.gain.linearRampToValueAtTime(0.0001, t + 1.0);
          const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 190; lp.Q.value = 2.5;
          const o1 = ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 55;
          const o2 = ctx.createOscillator(); o2.type = 'sawtooth'; o2.frequency.value = 55.9;
          const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 6.5;
          const lg = ctx.createGain(); // tremolo amplitude, faded in and out
          lg.gain.setValueAtTime(0.0001, t);
          lg.gain.linearRampToValueAtTime(0.08, t + 0.18);
          lg.gain.linearRampToValueAtTime(0.0001, t + 1.0);
          lfo.connect(lg); lg.connect(g.gain);
          o1.connect(lp); o2.connect(lp); lp.connect(g); g.connect(this._sfxGain); // SFX bus (0.5, R58.2)
          [o1, o2, lfo].forEach((o) => { o.start(t); o.stop(t + 1.1); });
          break;
        }
        case 'shockwaveTelegraph': {
          // A2+ ground-ring wind-up: ~0.7s of chest pressure, NOT an attack.
          // One call per state entry; the interval guard stops same-frame
          // double-calls from stacking a second rumble.
          if (t - this._lastShockTel < 0.6) return;
          this._lastShockTel = t;
          // Slow 40→90Hz rise with a 0.2s onset: pressure building under you
          // (PC chest pressure — on a phone the sine fundamental sits under
          // the speaker's cutoff, which is fine: it is no longer the only
          // layer)
          this._tone({ t, type: 'sine', f0: 40, f1: 90, dur: 0.7, gain: 0.34, attack: 0.2 });
          // Faint detuned triangle thickens the rumble
          this._tone({ t: t + 0.06, type: 'triangle', f0: 44, f1: 88, dur: 0.64, gain: 0.07, attack: 0.25 });
          // b59.114 (audit, FE): THE PHONE FLOOR. This is the shared "the
          // room is about to be a problem" cue of ~15 verbs, and its whole
          // in-band content was a 0.045-gain noise bed capped at 260Hz —
          // near-silence on a phone speaker (the sine spent its entire
          // 40→90Hz rise under the 150Hz cutoff). A rising saw growl from
          // 150Hz carries its own upper partials into the band (the
          // b59.72/73 register contract), and the gravel opens wider.
          // Device gate: the well is the test case — its frame-1 tell is
          // audio-only, so if this rumble doesn't land on a phone the
          // well's tell is dark.
          this._tone({ t: t + 0.05, type: 'sawtooth', f0: 150, f1: 300, dur: 0.65, gain: 0.05, attack: 0.25 });
          this._noiseHit({ t, dur: 0.7, gain: 0.07, type: 'lowpass', f0: 90, f1: 480 });
          break;
        }
        case 'strikeTelegraph': {
          // b59.112 (device: the Tempest strike read as "a noise, then the
          // screen flashed red"): the strike gets its OWN voice — not the
          // generic ground rumble the ring shares. The storm's identity is
          // the sky CHARGING: a thin electric whine rising 320→1400Hz across
          // the 0.8s windup (a detuned pair so it shimmers) over a high static
          // bed. The player HEARS the lightning building before it lands.
          if (t - this._lastStrikeTel < 0.6) return; // one charge per windup
          this._lastStrikeTel = t;
          this._tone({ t, type: 'sine', f0: 320, f1: 1400, dur: 0.8, gain: 0.10, attack: 0.25 });
          this._tone({ t, type: 'triangle', f0: 322, f1: 1390, dur: 0.8, gain: 0.05, attack: 0.3 });
          this._noiseHit({ t: t + 0.15, dur: 0.65, gain: 0.05, type: 'highpass', f0: 2400, f1: 5200 });
          break;
        }
        case 'shockwave': {
          // The ring detonates: sub-thump, louder than 'boss' but ~0.4s — the
          // short decay is what keeps the 'hurt' audible when the ring
          // crosses you moments after the boom.
          if (t - this._lastShock < 0.5) return; // one boom per ring
          this._lastShock = t;
          this._tone({ t, type: 'sine', f0: 120, f1: 30, dur: 0.4, gain: 0.6, attack: 0.003 });
          // low-band gravel crash, fast decay + a brief high-band crackle
          this._noiseHit({ t, dur: 0.28, gain: 0.26, type: 'lowpass', f0: 700, f1: 110 });
          this._noiseHit({ t, dur: 0.1, gain: 0.09, type: 'highpass', f0: 1500, q: 0.7 });
          break;
        }
        case 'overclock': {
          // b59.114 (audit, FE): THE CORRUPT CORE's OWN voice — the one verb
          // where the shared ground rumble LIES (the Core stands still
          // white-hot, nothing touches the floor, yet the "ground is
          // happening" cue played and sent the player hunting for a red
          // ring that never comes). The data-core's identity is HEAT: a
          // rising saw/triangle whine 200→420Hz over the 0.8s windup, a
          // tick as it arms. Clears the phone floor (saw 150+, partials).
          if (t - this._lastOverclockTel < 0.6) return;
          this._lastOverclockTel = t;
          this._tone({ t, type: 'sawtooth', f0: 200, f1: 420, dur: 0.8, gain: 0.06, attack: 0.2 });
          this._tone({ t, type: 'triangle', f0: 203, f1: 424, dur: 0.8, gain: 0.04, attack: 0.25 });
          this._noiseHit({ t: t + 0.7, dur: 0.08, gain: 0.06, type: 'highpass', f0: 2000, q: 2 });
          break;
        }
        case 'whipSwing': {
          // b59.114 (audit, FE): THE TAIL WHIP's swing — the 0.4s 120°
          // crescent used to swing in TOTAL silence (the windup borrowed
          // the Foundry's groan; the bite came soundless). A sharp
          // high-band CRACK — a transient, phone-speaker safe, no sine-
          // fundamental problem — over a short low thwip.
          if (t - this._lastWhipSwing < 0.4) return;
          this._lastWhipSwing = t;
          this._noiseHit({ t, dur: 0.12, gain: 0.14, type: 'highpass', f0: 1800, f1: 3000, q: 0.8 });
          this._tone({ t, type: 'sawtooth', f0: 300, f1: 80, dur: 0.1, gain: 0.05, attack: 0.002 });
          break;
        }
        case 'sporeLand': {
          // b59.114 (audit, FE): THE HERON DROPS THE BOG-SPORE — the blob's
          // landing (a big visible crash + the 80px burst + two darts) was
          // the signature's silent payoff. A heavy wet PLOP + the dart
          // hiss out of the mud.
          if (t - this._lastSporeLand < 0.5) return;
          this._lastSporeLand = t;
          this._tone({ t, type: 'sine', f0: 110, f1: 45, dur: 0.25, gain: 0.26, attack: 0.004 });
          this._noiseHit({ t, dur: 0.2, gain: 0.1, type: 'lowpass', f0: 400, f1: 140 });
          this._noiseHit({ t: t + 0.05, dur: 0.15, gain: 0.035, type: 'highpass', f0: 3000, f1: 5000 });
          break;
        }
        case 'bleedLand': {
          // b59.114 (audit, FE): THE BLEED — the blot's landing (the
          // signature's first beat) was silent. A soft heavy SLOP: the
          // inkwell's identity is weight (low body + wet bed; the 300Hz
          // bed start is the phone-legible part).
          if (t - this._lastBleedLand < 0.5) return;
          this._lastBleedLand = t;
          this._tone({ t, type: 'sine', f0: 90, f1: 45, dur: 0.3, gain: 0.2, attack: 0.004 });
          this._noiseHit({ t, dur: 0.25, gain: 0.08, type: 'lowpass', f0: 300, f1: 100 });
          break;
        }
        case 'carrierBurst': {
          // b59.114 (audit, FE): THE CARRIER — the marked cell BURSTS. The
          // consequence of a choice the player was watching (shoot the
          // swell or eat it) — the mark running out must be HEARD, or the
          // lesson doesn't land. A pop: short body + a bandpass click.
          if (t - this._lastCarrierBurst < 0.5) return;
          this._lastCarrierBurst = t;
          this._tone({ t, type: 'sine', f0: 90, f1: 40, dur: 0.15, gain: 0.28, attack: 0.002 });
          this._noiseHit({ t, dur: 0.12, gain: 0.07, type: 'bandpass', f0: 900, f1: 400, q: 1 });
          break;
        }
        case 'sunsetPool': {
          // b59.114 (audit, FE): THE SUN SETS — the molten pool forms at
          // the lunge's end (the fight's exhale; the pool then ticks
          // quietly). A brief molten SIZZLE splat — high band only,
          // phone-safe.
          if (t - this._lastSunsetPool < 0.5) return;
          this._lastSunsetPool = t;
          this._noiseHit({ t, dur: 0.3, gain: 0.05, type: 'highpass', f0: 2500, f1: 4200 });
          this._tone({ t, type: 'sine', f0: 200, f1: 80, dur: 0.18, gain: 0.05, attack: 0.003 });
          break;
        }
        case 'stompLift': {
          // b59.27 (FE act): THE FOUNDRY SLAMS — the LIFT is the tell: a
          // rising STRUCTURAL GROAN (heavy metal stressing, pitch climbing
          // as the mass comes up) under a high plate rattle (the floor's
          // own warning, phone-speaker legible). 0.9s = the windup.
          this._tone({ t, type: 'sawtooth', f0: 34, f1: 72, dur: 0.9, gain: 0.14, attack: 0.18, filterFreq: 300 });
          this._tone({ t: t + 0.04, type: 'sine', f0: 36, f1: 76, dur: 0.86, gain: 0.16, attack: 0.18 });
          this._noiseHit({ t, dur: 0.9, gain: 0.05, type: 'bandpass', f0: 500, f1: 1500, q: 1.2 });
          break;
        }
        case 'stompImpact': {
          // b59.27 (FE act): the STOMP — the campaign's lowest, heaviest
          // thump (the ball's muffled underwater thump, one register
          // lower), with a ring of metal-on-metal clangs around it. The
          // phone's haptic is the 24px shake, not this.
          this._tone({ t, type: 'sine', f0: 90, f1: 21, dur: 0.7, gain: 0.75, attack: 0.002 });
          this._noiseHit({ t, dur: 0.45, gain: 0.32, type: 'lowpass', f0: 800, f1: 80 });
          this._tone({ t: t + 0.02, type: 'square', f0: 820, f1: 780, dur: 0.30, gain: 0.035, attack: 0.001 });
          this._tone({ t: t + 0.03, type: 'square', f0: 1260, f1: 1210, dur: 0.24, gain: 0.028, attack: 0.001 });
          this._tone({ t: t + 0.045, type: 'square', f0: 1890, f1: 1800, dur: 0.18, gain: 0.022, attack: 0.001 });
          this._noiseHit({ t, dur: 0.12, gain: 0.12, type: 'highpass', f0: 2200, q: 0.7 });
          break;
        }
        case 'sawPlace': {
          // b59.78: THE FOUNDRY PLACES — a saw drops onto the line: a
          // metallic CLACK (the disc seats on steel) under a short
          // rising BUZZ (the blade spins up). Three of these at 0.55s —
          // the placing itself is the sound.
          this._noiseHit({ t, dur: 0.08, gain: 0.16, type: 'highpass', f0: 1800, q: 1.0 });
          this._tone({ t: t + 0.012, type: 'sawtooth', f0: 210, f1: 430, dur: 0.32, gain: 0.055, attack: 0.012, filterFreq: 1400 });
          break;
        }
        // b59.27 (QA N1): the crack's hiss moved to startCrackHiss() below
        // — it's a per-crack voice with a STOP handle, because the decay
        // clock must end when the crack seals early or the descent takes
        // the floor away, not only when the scheduled fade runs out.
        case 'phase': {
          // A3 void flicker: a "reversed" whoosh — bandpass sweeps up while the
          // gain snaps OFF instead of fading — plus a tiny detuned high-sine
          // pair. Subtle: a reality glitch, not a jumpscare.
          const ctx = this._ctx;
          const src = ctx.createBufferSource(); src.buffer = this._noise();
          const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
          f.frequency.setValueAtTime(500, t);
          f.frequency.exponentialRampToValueAtTime(4200, t + 0.22);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(0.15, t + 0.2);
          g.gain.setValueAtTime(0.0001, t + 0.24); // hard cut = the reversed snap
          src.connect(f); f.connect(g); g.connect(this._sfxGain); // SFX bus (0.5, R58.2)
          src.start(t); src.stop(t + 0.3);
          this._tone({ t, type: 'sine', f0: 2489, dur: 0.3, gain: 0.05, attack: 0.05 });
          this._tone({ t, type: 'sine', f0: 2520, dur: 0.3, gain: 0.05, attack: 0.05 });
          break;
        }
        case 'enrage': {
          // b59.116 (player: "wardens feel a bit too easy"): THE ENRAGE —
          // the fight dragged past the 80s mark and the Warden stops
          // holding back. The cue is the body going WHITE-HOT (render);
          // this voice embellishes: a rising GROWL (saw 120→280 clears the
          // 100Hz partial-wave floor and carries its own upper partials
          // into the phone band) over a low body thump (PC chest).
          if (t - this._lastEnrage < 2) return;
          this._lastEnrage = t;
          this._tone({ t, type: 'sawtooth', f0: 120, f1: 280, dur: 0.7, gain: 0.08, attack: 0.15 });
          this._tone({ t, type: 'triangle', f0: 123, f1: 282, dur: 0.7, gain: 0.05, attack: 0.2 });
          this._tone({ t, type: 'sine', f0: 55, f1: 40, dur: 0.4, gain: 0.16, attack: 0.01 });
          this._noiseHit({ t, dur: 0.35, gain: 0.1, type: 'lowpass', f0: 500, f1: 150 });
          break;
        }
        case 'gameover':
          // slow power-down: falling tones through a closing lowpass + final thud
          this._tone({ t, type: 'sine', f0: 330, f1: 41.2, dur: 1.8, gain: 0.2, attack: 0.01, filterFreq: 3000, filterF1: 160 });
          this._tone({ t, type: 'sine', f0: 220, f1: 27.5, dur: 1.8, gain: 0.1, attack: 0.01, filterFreq: 2500, filterF1: 140 });
          this._tone({ t: t + 1.35, type: 'sine', f0: 50, f1: 30, dur: 0.55, gain: 0.22, attack: 0.01 });
          break;
        case 'exhale': {
          // b59.39 (FE "the cave exhales"): the Warden is dead and the room
          // releases its held breath. A long low SIGH — a lowpass noise
          // swell that blooms then slowly falls — under a sub that settles.
          // It FOLLOWS the 'bossdown' boom by 0.5s (FE SHIP-WITH-CHANGES:
          // the payoff first, the breath AFTER — same-instant, the boom
          // buries the quiet low swell on phone speakers; offset, it is
          // "you win… and the room exhales"). The music's pressure drops
          // on the same frame the boom lands, so the bed has already
          // loosened when the sigh arrives. ~2.2s, quiet: a relief, not an event.
          const te = t + 0.5;
          const ctx = this._ctx;
          const src = ctx.createBufferSource(); src.buffer = this._noise();
          const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.6;
          f.frequency.setValueAtTime(220, te);
          f.frequency.exponentialRampToValueAtTime(900, te + 0.3);  // the breath opens
          f.frequency.exponentialRampToValueAtTime(180, te + 2.2); // then falls
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, te);
          g.gain.linearRampToValueAtTime(0.16, te + 0.35);
          g.gain.exponentialRampToValueAtTime(0.0001, te + 2.2);
          src.connect(f); f.connect(g); g.connect(this._sfxGain);
          src.start(te); src.stop(te + 2.3);
          this._tone({ t: te, type: 'sine', f0: 66, f1: 41, dur: 2.0, gain: 0.12, attack: 0.3 });
          break;
        }
        case 'siege': {
          // b59.39: the one heavy batch per depth crosses the floor — the
          // "wall you break". The room answers before the wave arrives: a
          // low gathering RUMBLE (a rising 30→70Hz bed) under a faint high
          // murmur (many small things moving). It is a warning you feel in
          // the floor, not an alarm: one per siege, guarded.
          if (t - this._lastSiege < 4) return;
          this._lastSiege = t;
          this._tone({ t, type: 'sine', f0: 30, f1: 70, dur: 2.4, gain: 0.30, attack: 0.5, filterFreq: 200, filterQ: 0.5 });
          this._tone({ t: t + 0.1, type: 'triangle', f0: 33, f1: 76, dur: 2.2, gain: 0.05, attack: 0.6 });
          const ctx = this._ctx;
          const src = ctx.createBufferSource(); src.buffer = this._noise();
          const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.1;
          f.frequency.setValueAtTime(700, t);
          f.frequency.linearRampToValueAtTime(1600, t + 2.2);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(0.045, t + 1.0);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
          src.connect(f); f.connect(g); g.connect(this._sfxGain);
          src.start(t); src.stop(t + 2.5);
          break;
        }
        case 'dieClose': {
          // b59.39: a death at point-blank (an enemy body, or the Warden,
          // on top of you) lands CLOSE — a heavy, near, body-on-body
          // thud with a short low crunch, distinct from the far 'gameover'
          // power-down. The host fires it when the killing blow was a
          // contact/boss hit, so a ranged kill keeps the quiet power-down.
          if (t - this._lastDieClose < 1.0) return;
          this._lastDieClose = t;
          this._tone({ t, type: 'sine', f0: 90, f1: 34, dur: 0.5, gain: 0.6, attack: 0.002, filterFreq: 500, filterQ: 0.6 });
          this._noiseHit({ t, dur: 0.22, gain: 0.3, type: 'lowpass', f0: 600, f1: 120 });
          this._noiseHit({ t: t + 0.02, dur: 0.12, gain: 0.1, type: 'bandpass', f0: 900, f1: 400, q: 1.2 });
          break;
        }
      }
    } catch (e) { /* one bad voice must never break the game */ }
  }

  // Begin the looping ambient bed. Idempotent; remembers intent until unlocked.
  startMusic() {
    if (!this._ok) return;
    this._musicWanted = true;
    try {
      if (!this._ctx) this.unlock();
      else if (this._ctx.state === 'running') this._startBed();
    } catch (e) {}
  }

  // b59.27 (FE act): the molten HISS — the crack's decay clock. Low in
  // the mix: a background clock, not an alarm; when it stops, the floor
  // is about to be floor again. `dur` is the crack's tuned life (a killed
  // Warden's crack hisses only its short cool) — the exponential fade IS
  // the cooling. Returns stop(): QA N1 made the clock stoppable — an
  // early seal or the descent kills the voice, it never outlives the crack.
  startCrackHiss(dur) {
    const dead = () => {};
    if (!this._ok) return dead;
    if (!this._ctx) { this.unlock(); if (!this._ctx) return dead; }
    if (this._ctx.state !== 'running') return dead;
    const ctx = this._ctx, t = ctx.currentTime;
    const d = Math.max(0.4, dur || 8);
    const src = ctx.createBufferSource(); src.buffer = this._noise();
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.9;
    f.frequency.setValueAtTime(2600, t);
    f.frequency.exponentialRampToValueAtTime(1600, t + d);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.055, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d); // the fade IS the cooling
    src.connect(f); f.connect(g); g.connect(this._sfxGain);
    src.start(t); src.stop(t + d + 0.05);
    this._crackHisses = this._crackHisses || [];
    this._crackHisses.push({ src, g });
    let stopped = false;
    return () => {
      if (stopped) return; stopped = true;
      const i = (this._crackHisses || []).findIndex((h) => h.src === src);
      if (i >= 0) this._crackHisses.splice(i, 1);
      try {
        const n = ctx.currentTime;
        g.gain.cancelScheduledValues(n);
        g.gain.setTargetAtTime(0.0001, n, 0.12);
        src.stop(n + 0.4);
      } catch (e) {}
    };
  }

  stopMusic() {
    this._musicWanted = false;
    this._well = false; // b59.25 (QA N1): the red-shift dies with the bed — a retry must not start red-shifted
    this._ball = false; // b59.26: the current drone dies with the bed, same seam
    if (this._crackHisses) { // b59.27 (QA N1): a hiss can't outlive the run
      const t0 = this._ctx ? this._ctx.currentTime : 0;
      this._crackHisses.forEach((h) => {
        try { h.g.gain.cancelScheduledValues(t0); h.g.gain.setTargetAtTime(0.0001, t0, 0.12); h.src.stop(t0 + 0.4); } catch (e) {}
      });
      this._crackHisses = [];
    }
    if (!this._ok || !this._musicOn || !this._ctx) return;
    this._musicOn = false;
    clearInterval(this._seqTimer); this._seqTimer = null;
    if (this._ballDrone) { // the drone can't outlive the fade
      try {
        const t = this._ctx.currentTime;
        this._ballDrone.g.gain.cancelScheduledValues(t);
        this._ballDrone.g.gain.setTargetAtTime(0.0001, t, 0.15);
        this._ballDrone.o.stop(t + 0.8);
      } catch (e) {}
      this._ballDrone = null;
    }
    const t = this._ctx.currentTime;
    const pad = this._pad, mg = this._musicGain;
    try {
      mg.gain.cancelScheduledValues(t);
      mg.gain.setTargetAtTime(0.0001, t, 0.3); // short fade-out
    } catch (e) {}
    setTimeout(() => { // after the fade, tear the pad down
      try {
        pad.oscs.concat(pad.lfo, pad.lfo2).forEach((o) => o.stop());
        mg.disconnect();
      } catch (e) {}
      // Identity guard: a one-tap retry inside these 1500 ms may have started a
      // NEW bed — tear down this old one, but only null the fields if they still
      // point at it (or the fresh run's pad would go silent).
      if (this._pad === pad) this._pad = null;
      if (this._musicGain === mg) this._musicGain = null;
    }, 1500);
  }

  // x in [0,1]: deeper in the run = denser tier, faster tempo, brighter pad.
  // R55: the tier (calm/active/intense) drives which 16-step pattern plays —
  // restarting the sequencer only when the tier actually changes.
  setIntensity(x) {
    const v = Math.max(0, Math.min(1, Number(x) || 0));
    const prevTier = this._tier();
    this._intensity = v;
    if (!this._ok || !this._musicOn || !this._ctx) return;
    const t = this._ctx.currentTime;
    try {
      // State-aware: while the deep choice's theatrical bed is up, or while
      // a Warden lives (boss), the bed stays darkened — 'boss' and 'descend'
      // can fire on the same frame, so this must not undo what
      // setBoss/setDim just scheduled (proven clobber, R7).
      this._pad.padFilter.frequency.setTargetAtTime(this._filterTarget(), t, 1.2);
      // R59: the boss bed no longer dims (×0.75 was hiding the tempo jump —
      // the fight must be LOUDER-faster, not quieter-faster).
      this._musicGain.gain.setTargetAtTime(this._musicLevel() * (this._dimmed ? 0.5 : 1), t, 1.0);
    } catch (e) {}
    if (this._tier() !== prevTier) this._restartSeq();
  }

  // b59.39: the CAVE's pressure (0..1) — the depth act's own envelope,
  // independent of the run's depth: the host passes the director's rhythm
  // envelope (quiet 0.5 → surge 1.25 → hold 1.1, normalized to 0..1), so
  // the bed LOOSENS into the exhale after a Warden's death and TIGHTENS as
  // the surge builds — sound carrying the same pressure/release rhythm the
  // spawn director already drives the swarm with. Called per frame; the
  // no-op skip keeps the hold steady and the ramps glide (τ 1.0-1.2s — a
  // pressure you feel settle, not a switch). State-aware like setIntensity:
  // the dim bed (deep choice) halves the result; the boss bed keeps its own
  // drive (the fight is tuned, not envelope-driven).
  setPressure(x) {
    const v = Math.max(0, Math.min(1, Number(x) || 0));
    if (v === this._pressure) return; // called per frame; only act on change
    this._pressure = v;
    if (!this._ok || !this._musicOn || !this._ctx) return;
    const t = this._ctx.currentTime;
    try {
      this._pad.padFilter.frequency.setTargetAtTime(this._filterTarget(), t, 1.2);
      this._musicGain.gain.setTargetAtTime(this._musicLevel() * (this._dimmed ? 0.5 : 1), t, 1.0);
    } catch (e) {}
  }

  // b59.39: the swarm's DENSITY (0/1) — a thick field thickens the melody.
  // The host passes 1 at 24+ live enemies; buildBar takes the rhythm grid
  // from the next tier's pocket (same seed, so the world's pocket holds —
  // only the note count grows). It applies on the next bar rebuild (every
  // 4 bars) — density is a texture, not an event, so the latency is a
  // feature: the music thickens as the field stays thick.
  setDensity(on) { this._dens = on ? 1 : 0; }

  // The deep choice's theatrical bed (R48: the dim state is gone, this is its
  // only owner — game.js sets it up for the offer and down on the choice):
  // 140Hz lowpass = the light going out, and the slow 1.2s release is the
  // flare's musical swell. Fast in, slow out.
  setDim(on) {
    this._dimmed = !!on;
    if (!this._ok || !this._musicOn || !this._ctx) return;
    const t = this._ctx.currentTime;
    try {
      // Respect the boss cap: a mid-boss re-light swells to the boss's darkened
      // bed, not to full brightness.
      this._pad.padFilter.frequency.setTargetAtTime(this._filterTarget(), t, on ? 0.35 : 1.2);
      this._musicGain.gain.setTargetAtTime(this._musicLevel() * (this._dimmed ? 0.5 : 1), t, on ? 0.4 : 1.2);
    } catch (e) {}
  }

  // Boss phase — R55 PLAYER FEEDBACK: "Warden on = more dramatic / higher
  // tempo" (the old bed SLOWED to a 73 BPM heartbeat while the Warden lived,
  // which read as a lull, not a threat). Now it's the DRIVE: tempo ×1.3,
  // pulse on every 4th step, staccato plucks with a tension-crunch before
  // the downbeat, and a sub layer under the pulse. Gives late runs (Warden
  // fight after Warden fight) a musical phase that FEELS like a boss fight.
  setBoss(on) {
    this._boss = !!on;
    if (!this._ok || !this._musicOn || !this._ctx) return;
    const t = this._ctx.currentTime;
    try {
      this._pad.padFilter.frequency.setTargetAtTime(this._filterTarget(), t, 0.8);
      this._musicGain.gain.setTargetAtTime(this._musicLevel() * (this._dimmed ? 0.5 : 1), t, 0.8);
    } catch (e) {}
    this._restartSeq(); // the drive in, the release back — always a tier change
  }

  // b59.25 (FE act): THE STAR FALLS — the music RED-SHIFTS with the well.
  // While the star is swelling/holding, the whole boss bed glides down a
  // SEMITONE — pad, plucks, bass pluck, kick, and the tempo — the red
  // giant's collapse you hear in your ears at phone-speaker volume (the
  // tell FE asked for). It snaps back on the collapse. No-ops when the
  // state is unchanged, so game.update can call it every frame.
  setWell(on) {
    const v = !!on;
    if (v === this._well) return;
    this._well = v;
    if (!this._ok || !this._musicOn || !this._ctx) return;
    try {
      if (this._pad && this._chordIdx != null) this._setChord(this._chordIdx); // the pad glides (0.35s)
    } catch (e) {}
    this._restartSeq(); // the tempo drops the step with the pitch
  }

  // b59.26 (FE act): THE BALL CLOSES — the CURRENT DRONE: a low sine under
  // the key (a fifth down two octaves) that swells in while the ring is
  // closing and fades on the compression. The world-true ear tell, the
  // well's semitone as its precedent. No-ops when unchanged, so
  // game.update can call it every frame.
  setBall(on) {
    const v = !!on;
    if (v === this._ball) return;
    this._ball = v;
    if (!this._ok || !this._musicOn || !this._ctx) return;
    try {
      if (v && !this._ballDrone) {
        const t = this._ctx.currentTime;
        const th = MUSIC_THEMES[this._themeKey] || MUSIC_THEMES.neon;
        const o = this._ctx.createOscillator();
        const g = this._ctx.createGain();
        o.type = 'sine';
        o.frequency.value = th.root * 0.25; // the deep current, under the key
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.05, t + 0.4); // the swell in
        o.connect(g); g.connect(this._musicGain);
        o.start(t);
        this._ballDrone = { o, g };
      } else if (!v && this._ballDrone) {
        const t = this._ctx.currentTime;
        const { o, g } = this._ballDrone;
        g.gain.cancelScheduledValues(t);
        g.gain.setTargetAtTime(0.0001, t, 0.2); // the fade on the compression
        o.stop(t + 1.2);
        this._ballDrone = null;
      }
    } catch (e) {}
  }

  // R55: key the bed to a world. Safe before the bed starts (just remembers),
  // mid-run it GLIDES the pad chord to the new world's key over 0.5s — the
  // descent is audible as the cave changing under you.
  setTheme(world) {
    if (!world || !MUSIC_THEMES[world]) return; // unknown world: keep the current key
    const changed = world !== this._themeKey;
    this._themeKey = world;
    if (!this._ok || !this._musicOn || !this._ctx || !changed) return;
    try {
      const t = this._ctx.currentTime, th = MUSIC_THEMES[world], r = th.root;
      const third = th.third === 'M' ? 4 : th.third === 'm' ? 3 : 7;
      const freqs = [r, r * 1.0045, r * 1.5, r * 2, r * 2 * Math.pow(2, third / 12),
        r * 4, r * 4 * Math.pow(2, third / 12), r * 6]; // + the air TRIAD (b57; R58.3)
      const waves = [th.pad, th.pad, th.pad, 'triangle', 'sine', 'sine', 'sine', 'sine'];
      this._pad.oscs.forEach((o, i) => { o.type = waves[i]; o.frequency.setTargetAtTime(freqs[i], t, 0.5); });
      // R58.5: the descent is a musical restart — back to the new world's
      // tonic, bar 0 of the form, and a fresh tune variant: each visit to a
      // world can bring a different phrase from its tune family.
      this._thirdInt = third;
      this._chordIdx = 0;
      this._barNo = 0;
      this._tuneVar = Math.floor(Math.random() * 3);
      this._prog = [0, degNear(th.scale, 7), degNear(th.scale, 5), degNear(th.scale, 7)];
      this._restartSeq();
    } catch (e) {}
  }

  toggleMute() {
    this._muted = !this._muted;
    if (this._ok && this._master && this._ctx) {
      try {
        this._master.gain.setTargetAtTime(this._muted ? 0 : this._volume, this._ctx.currentTime, 0.04);
      } catch (e) {}
    }
  }

  get muted() { return this._muted; }

  _initGraph() {
    const ctx = (this._ctx = new this._AC());
    this._master = ctx.createGain();
    this._master.gain.value = this._muted ? 0 : this._volume;
    // R58.2 player call (device): after the b58.1 music lift, "the SFX are
    // still much louder — halve their volume". One bus for the whole SFX
    // family (every SFX flows through _tone/_noiseHit, which default to
    // this node) instead of touching ~20 tuned per-effect gains: the
    // relative SFX balance is preserved, the music keeps its fader.
    this._sfxGain = ctx.createGain();
    // R58.4 (device): 0.5 → 0.35 — after the halving the SFX were "still
    // very prominent". SFX are transients in the phone's most-efficient
    // band (1.5-3kHz); the continuous music needs to outweigh them, not
    // merely match them.
    this._sfxGain.gain.value = 0.35;
    this._sfxGain.connect(this._master);
    const comp = ctx.createDynamicsCompressor(); // keeps stacked voices from clipping
    comp.threshold.value = -18; comp.knee.value = 24; comp.ratio.value = 4;
    comp.attack.value = 0.004; comp.release.value = 0.18;
    this._master.connect(comp);
    comp.connect(ctx.destination);
  }

  _noise() {
    if (this._noiseBuf) return this._noiseBuf;
    const ctx = this._ctx;
    const len = Math.floor(ctx.sampleRate); // 1 s of white noise, reused everywhere
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return (this._noiseBuf = buf);
  }

  // Oscillator voice (freq ramp + gain envelope). o: { t, type, f0, f1?, dur, gain, attack, filterFreq?, filterF1?, filterQ? }
  _tone(o, dest) {
    const ctx = this._ctx;
    const t = o.t;
    const osc = ctx.createOscillator();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1 != null) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f1), t + o.dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(o.gain != null ? o.gain : 0.2, t + (o.attack != null ? o.attack : 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    let head = osc;
    if (o.filterFreq) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass'; f.Q.value = o.filterQ != null ? o.filterQ : 0.8;
      f.frequency.setValueAtTime(o.filterFreq, t);
      if (o.filterF1 != null) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.filterF1), t + o.dur);
      head.connect(f);
      head = f;
    }
    head.connect(g);
    g.connect(dest || this._sfxGain); // SFX default to the SFX bus (0.5, R58.2); music passes _musicGain explicitly
    osc.start(t);
    osc.stop(t + o.dur + 0.08);
  }

  // One filtered noise burst. o: { t, dur, gain, type, f0, f1?, q? }
  _noiseHit(o, dest) {
    const ctx = this._ctx;
    const t = o.t;
    const src = ctx.createBufferSource();
    src.buffer = this._noise();
    const f = ctx.createBiquadFilter();
    f.type = o.type || 'lowpass'; f.Q.value = o.q != null ? o.q : 0.8;
    f.frequency.setValueAtTime(o.f0, t);
    if (o.f1 != null) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t + o.dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(o.gain != null ? o.gain : 0.2, t + Math.min(0.02, o.dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    src.connect(f); f.connect(g); g.connect(dest || this._sfxGain); // SFX bus (0.5, R58.2)
    src.start(t);
    src.stop(t + o.dur + 0.05);
  }

  // R55: the bed, built from the world's musical identity (MUSIC_THEMES):
  // a low chord (root / detuned copy / fifth / octave / colour note),
  // lowpassed with slow shimmer+breathing LFOs, and a 16-step sequencer
  // (the pulse + the seeded melodic walk).
  _startBed() {
    if (this._musicOn || !this._ctx || this._ctx.state !== 'running') return;
    const ctx = this._ctx, t = ctx.currentTime;
    this._musicOn = true;
    const th = MUSIC_THEMES[this._themeKey] || MUSIC_THEMES.neon;

    this._musicGain = ctx.createGain();
    this._musicGain.gain.setValueAtTime(0.0001, t);
    this._musicGain.gain.exponentialRampToValueAtTime(this._musicLevel(), t + 2); // slow fade-in
    this._musicGain.connect(this._master);

    // R58 player call (device): "the music is much quieter than the SFX".
    // The pad was mix-conservative (0.14) and the bus sat at 0.3-0.55 —
    // continuous music at ~1/5 of a kill thock. Pad up to 0.16 + the bus
    // lift below: the bed now runs ~2x — present under the SFX, which keep
    // their peaks (the master compressor is the ceiling, not the balance).
    // b59.40 (device): "the pad chords are still too loud… half them at
    // least" — 0.16 → 0.08. The R58 lift (0.14→0.16) fixed "music quieter
    // than the SFX" by lifting the whole bed, but the sustained chord is
    // what the ear sums over time — halved, the plucks and the act's
    // pressure/release sit ON TOP of the chord instead of in it.
    // b59.43 (device, the chord-off diagnostic): the loud "chord" on a
    // phone was the AIR TRIAD (its bus bypassed padGain entirely — every
    // earlier "reduce the chord" pass turned down this pad, which sits at
    // 37-260Hz, mostly below a phone speaker's range). The player's call
    // on the confirmed diagnosis: the triad comes back REDUCED, and this
    // bass pad goes back up — it is the room, and the phone can't push it
    // hard anyway.
    const padGain = ctx.createGain(); padGain.gain.value = 0.08;
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass'; padFilter.Q.value = 0.6;
    padFilter.frequency.value = th.bright;

    const r = th.root;
    const third = th.third === 'M' ? 4 : th.third === 'm' ? 3 : 7;
    // R59.2 (device): "the chords seem very loud in undergrowth — did you
    // not reduce their volume globally?" — the gain IS global; the triad's
    // PITCH is not. The triad sits at 4x/6x the theme's root, so F2+ worlds
    // (microbe: 523-786Hz) render at the peak of a phone speaker's
    // efficiency while D1/E1 worlds (mecha/abyss: 147-247Hz) render far
    // quieter at the SAME gain — the mix is flat, the phone is not.
    // Normalize the triad by the theme's root: the chord sits at the same
    // PERCEIVED level in every key — hot keys down, inaudible-low keys up.
    // R59.10 (device): "the chords are way too loud in levels other than
    // neon — in neon they are quite low pitch so hard to hear." The sqrt
    // ratio was too gentle (microbe only −29%). NEON is the confirmed-
    // right anchor (its 220-330Hz triad is the level the player accepts),
    // so normalize LINEARLY vs neon's root (55Hz): each octave of chord
    // pitch above neon costs a real share of gain.
    //   neon 55 → 1.00 · numbers 73.4 → 0.75 · garden 87.3 → 0.63
    //   starlight 98 → 0.56 · circuit 110 → 0.50 · microbe 130.8 → 0.45 (floor)
    // R59.12 (device, b59.10 playtest): "Played the microbe — the chords are
    // crazy loud." Linear undercorrects exactly where it matters: the triad
    // sits at 4×/6× the root, so microbe's chord is 523-786Hz — the PEAK of
    // a phone speaker's efficiency band — while the neon anchor (220-330Hz)
    // is on its falling flank. Perceived loudness there grows FASTER than
    // the gain ratio, so above the hot-band edge (root 98: triad 392-588Hz)
    // the correction steepens to quadratic, continuous at 0.56:
    //   circuit 110 → 0.44 · microbe 130.8 → 0.31 (one clean 0.7× step)
    // Low roots stay at the 1.15 ceiling exactly as before (mecha/abyss
    // were already clamped there — their chords are below the phone's band
    // and need the full boost, which the player has never complained about).
    // b59.28 (device, b59.27 playtest): "the chords are still too loud
    // when they are not the lower sounds from neon" — two misses in this
    // table, both found by the player: (1) the LOW pad (root/fifth/
    // octave) ran at FULL gain in every key, so in the high-root worlds
    // (circuit A2: 110-220Hz) the low chord sat at full gain in the
    // phone's most-efficient band — it now gets the same per-key
    // normalization (lowMul); (2) the air triad's 55/root "boost" for
    // sub-55 roots assumed the air was sub-band — but the air sits at
    // 4×root, so ember's air (196-294Hz) is IN the band and was running
    // 12% ABOVE the neon reference. The boost belongs to the LOW voices
    // only; the air is flat at the neon anchor for roots ≤ 55.
    const TRI_REF = 55; // A2: neon's root — the world where the level is right
    const TRI_HOT = 98; // G2: above this the triad is IN the phone's hot band
    const triMul = th.root <= TRI_REF
      ? 1.0 // the air at 4×root is in-band for every root that exists — the neon anchor, no boost
      : th.root <= TRI_HOT
        ? TRI_REF / th.root
        : (TRI_REF / TRI_HOT) * Math.pow(TRI_HOT / th.root, 2);
    const lowMul = th.root <= TRI_REF
      ? Math.min(1.15, Math.max(0.45, TRI_REF / th.root)) // the sub-band room: the low chord IS the room in the deep roots (unchanged)
      : triMul; // in-band roots: the same per-key normalization as the air
    const notes = [
      [r, th.pad, 0.5 * lowMul],               // the world's root (b59.28: per-key normalized — the circuit's low chord was full-gain in the phone's hot band)
      [r * 1.0045, th.pad, 0.4 * lowMul],      // detuned copy: slow beating, warm thickness
      [r * 1.5, th.pad, 0.3 * lowMul],         // the fifth
      [r * 2, 'triangle', 0.26 * lowMul],      // the octave
      [r * 2 * Math.pow(2, third / 12), 'sine', 0.16 * lowMul], // the mode's colour note
      // b57 (device): the AIR — the chord up two octaves, in the band a
      // phone speaker can render. R58.3 player call (device): "if there are
      // multiple parts to the music I can't hear them, only the single
      // notes" — the low chord (37-260Hz) is below a phone's range, and the
      // pad lowpass (bright 300-760, LFO ±180) choked even the old two-note
      // air. The air is now a TRIAD (root / third / fifth, 147-786Hz — the
      // chord you actually hear on a phone) on its own UNFILTERED path to
      // the music bus: sines are pure, the lowpass would only darken them.
      // R58.4 (device): "still didn't really hear the chords" — triad up
      // ~40%: the chord must OUT-WEIGH the SFX transients, which sit at
      // 1.5-3kHz, exactly where a phone speaker is most efficient.
      // R58.7 (device): "the chords are a bit loud now compared to the
      // plucks" — the melody is the foreground: plucks up, triad down a
      // notch (still well above the inaudible b58.2 level).
      // R59 (device): "the chords are still too loud — reduce to two
      // thirds, pluck a little more": triad ×2/3, pluck 0.16 → 0.19.
      // R59.2: × triMul — per-key perceived-level normalization (above).
      // R59.4 (device): "in general the chords are still far too loud" —
      // another clean half: the triad is CONTINUOUS sound in the phone's
      // most-efficient band, and continuous tones need to sit well below
      // transient ones at the same gain to feel "background". Plucks
      // (0.24) are the foreground; the chord is the room, not the voice.
      // R59.6 (device, b59.5 playtest): "reduce the pluck volume a bit and
      // increase the chord volume" — the room got TOO quiet with the voice
      // still full: back to ~3/5 of the pre-b59.4 level (0.10/0.07/0.05).
      // b59.27 (device): "the pad chords are still too loud and droning"
      // — a clean half of the current level (0.05/0.035/0.025). The chord
      // is continuous sound in the phone's most-efficient band: it keeps
      // the room, the plucks keep the voice.
      // b59.43 (device): ×0.4 of the b59.27 level — the chord-off
      // diagnostic proved the triad was the loud element on device, and
      // the player's call is "reduce, don't kill": present, but clearly
      // under the plucks and the SFX transients.
      [r * 4, 'sine', 0.02 * triMul],
      [r * 4 * Math.pow(2, third / 12), 'sine', 0.014 * triMul],
      [r * 6, 'sine', 0.01 * triMul],         // the fifth, up two octaves
    ];
    const airGain = ctx.createGain(); airGain.gain.value = 1.0; // b59.43: un-muted — the triad's level now lives in the note gains below (the dial that was actually audible on device)
    airGain.connect(this._musicGain); // unfiltered air path (R58.3)
    const oscs = notes.map(([f, ty, gv], i) => {
      const o = ctx.createOscillator(); o.type = ty; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.value = gv;
      o.connect(g); g.connect(i >= 5 ? airGain : padGain); o.start(t);
      return o;
    });

    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.06;
    const lfoG = ctx.createGain(); lfoG.gain.value = 180;
    lfo.connect(lfoG); lfoG.connect(padFilter.frequency); lfo.start(t); // shimmer
    const lfo2 = ctx.createOscillator(); lfo2.frequency.value = 0.09;
    const lfo2G = ctx.createGain(); lfo2G.gain.value = 0.035;
    lfo2.connect(lfo2G); lfo2G.connect(padGain.gain); lfo2.start(t); // breathing

    padGain.connect(padFilter);
    padFilter.connect(this._musicGain);
    this._pad = { oscs, lfo, lfo2, padGain, padFilter };

    // R58.5: the pad's harmonic state. The chord CYCLES (see _setChord) —
    // "one chord held forever with no change" was the b58.4 complaint.
    // _prog = tonic, fifth, fourth, fifth (scale-degree indices) — the
    // I–V–IV–V cycle, in-key for every world by construction.
    this._thirdInt = third;
    this._chordIdx = 0;
    this._prog = [0, degNear(th.scale, 7), degNear(th.scale, 5), degNear(th.scale, 7)];
    if (this._tuneVar == null) this._tuneVar = 0;

    this._restartSeq();
  }

  // R58.5: move the whole pad (all 8 voices) to chord k of the world's
  // scale — the same glide setTheme uses for descents, so the change is
  // audible as the cave shifting under you, not a cut.
  _setChord(k) {
    if (!this._ok || !this._ctx || !this._pad) return;
    const th = MUSIC_THEMES[this._themeKey] || MUSIC_THEMES.neon;
    const r = th.root * (this._well ? Math.pow(2, -1 / 12) : 1); // b59.25: the red-shift
    const kse = th.scale[k % th.scale.length];
    const roles = [0, 0, 7, 12, this._thirdInt, 24, 24 + this._thirdInt, 31];
    const t = this._ctx.currentTime;
    this._pad.oscs.forEach((o, i) => {
      let f = r * Math.pow(2, (roles[i] + kse) / 12);
      if (i === 1) f *= 1.0045; // the detuned copy keeps its slow beating
      o.frequency.setTargetAtTime(f, t, 0.35);
    });
  }

  // R58 (device): 0.3+0.25i → 0.5+0.3i — the bus lift that puts the bed in
  // conversation with the SFX (calm 0.5, deep run 0.8; the boss dim x0.75
  // still lets the heartbeat own the Warden's frame).
  // b59.39: +0.1*pressure — the act's own envelope (the quiet after a
  // Warden's death loosens the bed, the surge tightens it) rides on top of
  // the depth's intensity without touching the R58-tuned 0.5+0.3i base.
  _musicLevel() { return 0.5 + 0.3 * this._intensity + 0.1 * this._pressure; }

  // calm (<0.35) / active (0.35-0.7) / intense (0.7+) — the Warden forces boss.
  _tier() {
    if (this._boss) return 'boss';
    if (this._intensity >= 0.7) return 'intense';
    if (this._intensity >= 0.35) return 'active';
    return 'calm';
  }

  _filterTarget() {
    const b = (MUSIC_THEMES[this._themeKey] || MUSIC_THEMES.neon).bright;
    if (this._dimmed) return 140;
    // R59.3 (device): the boss darkening (min(b, 300)) is gone — it was
    // swallowing the tempo jump at the exact moment it happened. The fight
    // now OPENS up: the drive should read as brighter-faster-louder, and
    // the hats/bass (see _stepTick) live in the upper band the old 300Hz
    // cap was deleting.
    if (this._boss) return Math.min(2400, b * 1.5);
    // b59.39: +0.4b*pressure — the surge brightens the pad as it builds;
    // restrained on purpose (the R58 brightness is intensity's, this is the
    // act's tension on top of it).
    return b + b * 1.6 * this._intensity + b * 0.4 * this._pressure;
  }

  // (Re)start the 16-step sequencer at the current tier's tempo.
  _restartSeq() {
    if (!this._ok || !this._musicOn || !this._ctx) return;
    clearInterval(this._seqTimer);
    this._pattern = buildBar(this._themeKey, this._tier(), this._barNo, this._tuneVar || 0, this._dens);
    if (this._well) this._pattern.bpm *= Math.pow(2, -1 / 12); // b59.25: the drive drops the step with the pitch
    this._stepIdx = 0;
    this._seqTimer = setInterval(() => this._stepTick(), Math.max(90, 60000 / (this._pattern.bpm * 4)));
  }

  // One step of the bar. Schedules from the audio clock (no interval drift).
  // R58.5: every bar boundary rebuilds the pattern (the 8-bar A/B form
  // needs each bar) and advances the pad's I–V–IV–V chord cycle every 2
  // bars — the music MOVES within a world, not just at descents.
  _stepTick() {
    if (!this._musicOn || !this._ctx) return;
    const t = this._ctx.currentTime;
    const th = MUSIC_THEMES[this._themeKey] || MUSIC_THEMES.neon;
    const bar = this._pattern || buildBar(this._themeKey, this._tier(), this._barNo, this._tuneVar || 0, this._dens);
    const idx = this._stepIdx;
    const swing = (th.swing && idx % 2 === 1) ? th.swing * 0.12 : 0;
    const wr = this._well ? Math.pow(2, -1 / 12) : 1; // b59.25: the red-shift (a semitone down)
    try {
      // b59.43 (player): percussion in the NORMAL game too — but it
      // ENTERS: the first ~16 bars of each level are bed + melody only
      // (the level's quiet opening), then the pulse/bass/hats come in.
      // _barNo resets on every descent (setTheme), so the gate is per
      // level. The Warden drive never builds — the fight is the climax.
      const percOn = this._boss || this._barNo >= 16;
      // b59.70 (player: "more interesting rhythm patterns for the
      // percussion"): the kit no longer plays one fixed loop — it plays
      // buildBar's per-bar DRUM GRIDS, which ride the melody's A A B B A A
      // B (fill) form: B bars syncopate (ghost kicks, 8th hats) and every
      // 8th bar a 16th snare fill rolls into the new phrase. The LEVELS
      // below are the device-tuned ones (b59.43/49/67) — only WHEN each
      // voice fires has changed.
      const dr = bar.drums || { kick: null, snare: null, hat: null };
      const k = percOn && dr.kick ? dr.kick[idx] : 0;
      if (k) {
        // b59.67 (device: "I can hear the snare and hi-hats but still
        // can't hear the kick drum at all"): the thump was a pure sine at
        // root/2 (18–65 Hz across the themes) — entirely under a phone
        // speaker's floor: the same diagnosed failure as the air triad.
        // The body sits at root (37–131 Hz) and a beater CLICK in the
        // 2.5 kHz band the snare/hi-hat already own makes the attack land
        // where the device is loud. Gains: 1 strong / 2 weak / 3 ghost —
        // the ghost rides just above the weak (the syncopation is a timing
        // surprise, not a volume one).
        this._tone({ t, type: 'sine', f0: th.root * wr, f1: th.root * 0.64 * wr, dur: 0.3, gain: k === 1 ? 1.0 : k === 2 ? 0.48 : 0.55, attack: 0.004 }, this._musicGain);
        this._noiseHit({ t, dur: 0.03, gain: k === 1 ? 0.15 : k === 2 ? 0.07 : 0.09, type: 'bandpass', f0: 2500, q: 1.2 }, this._musicGain); // the beater click — the kick's "tack" (the band the device hears)
        if (this._boss && k === 1)
          this._tone({ t, type: 'sine', f0: th.root * 0.5 * wr, f1: th.root * 0.32 * wr, dur: 0.24, gain: 0.42, attack: 0.003 }, this._musicGain); // the sub under the drive (downbeats only — the eighths are busy; R59.9 ×2; b59.43 ×1.31: 0.32 → 0.42) — b59.67: up an octave (root/2), now a true sub an octave under the raised kick
      }
      if (percOn) {
        // the SNARE. b59.49 (device): "I can't hear any drums other than
        // the ticking" — the drive was kick + tick, the kit had no snare.
        // Now: the backbeat (1) lands on beats 2 & 4 (the old code fired
        // step 4 only — the comment said "2 and 4", the grid makes it
        // true), and the fill-roll hits (2) climb the last 16ths into the
        // downbeat (the gain steps up 0.05 per 16th — the roll ACCELERATES
        // by ear even at a fixed tempo).
        const s = dr.snare ? dr.snare[idx] : 0;
        if (s)
          this._noiseHit({ t, dur: s === 2 ? 0.08 : 0.1, gain: s === 2 ? (this._boss ? 0.25 : 0.16) + 0.05 * (idx - 11) : (this._boss ? 0.3 : 0.15), type: 'bandpass', f0: 2200, q: 0.9 }, this._musicGain);
        // the HAT: closed "tick" (1) on the offbeats (A bars) or 8ths
        // (B bars / thick swarm), the OPEN hat (2) on the fill bar's
        // "and of four" (longer decay — the lean into the new phrase).
        const h = dr.hat ? dr.hat[idx] : 0;
        if (h)
          this._noiseHit({ t, dur: h === 2 ? 0.28 : 0.045, gain: h === 2 ? 0.13 : 0.16 * (this._boss ? 1 : 0.7), type: 'highpass', f0: 7000, q: 0.7 }, this._musicGain);
        // The percussive layer. R59.3 (device): "make the warden music
        // more exciting — a bass pluck instrument and a percussive
        // element": the bass pluck is a REAL instrument, not a thump — it
        // plays the pad's I–V–IV–V chord cycle (this._chordIdx) an octave
        // below the melody, in triangle, MOVING with the harmony. b59.43
        // (player): the same layer now plays in normal game from bar 16
        // at ×0.7 of the drive's level, with the bass pluck landing on
        // the PULSE steps (so it breathes with the intensity tier: calm
        // 2/bar → intense 4/bar; the boss keeps every step at full
        // level) and the hat keeping the offbeat.
        // b59.49 (device, in the Warden fight): "bass notes are too loud" —
        // the drive's pluck lands on EVERY step at full level (the normal
        // game lands it on pulse steps only), so the fight's bass read as a
        // wall. Boss ×0.5 (0.58 → 0.29); the normal level is untouched.
        const pm = this._boss ? 0.5 : 0.7;
        const ch = this._chordIdx != null ? th.scale[this._chordIdx % th.scale.length] : 0;
        const bf = th.root * 2 * Math.pow(2, ch / 12) * wr;
        if (this._boss || bar.pulse[idx])
          this._tone({ t, type: 'triangle', f0: bf, f1: bf * 0.985, dur: 0.3, gain: 0.58 * pm, attack: 0.003 }, this._musicGain); // R59.9 ×2: 0.22 → 0.44; b59.43 ×1.31: 0.44 → 0.58; b59.49: boss 0.29 — (the hat and snare above it now come from the b59.70 drum grids)
      }
      const deg = bar.pluck[idx];
      if (deg != null && deg < th.scale.length) {
        // R59.3 (device): the melody's register is per-world (th.oct) —
        // abyss/ocean/swamp crawl two octaves under the default,
        // microbe/crystal/starlight/candy/pantry float above.
        const base = th.root * (th.oct || (th.root < 61 ? 4 : 3));
        const f = base * Math.pow(2, th.scale[deg] / 12) * wr;
        const stacc = this._boss;
        // b57 (device): dur 0.7 → 0.9 — at calm tempo a step is ~210ms, so
        // the note's release overlaps its neighbour and the phrase connects.
        // R58.5: the per-note length from the tune (opener long, landing
        // longest — the cadence rings); the boss's staccato stays short.
        // R59.3: the note's base length is per-world (th.pluckDur) — inkwell
        // drips 0.5, swamp sludges 1.5, space drifts 1.4.
        const dMul = (bar.dur && bar.dur[idx] != null) ? bar.dur[idx] : 1;
        // R58.7: pluck 0.12 → 0.16 — the melody in front of the chord bed.
        // R59: 0.16 → 0.19 with the triad at ×2/3 — the melody leads now.
        // R59.3 (device): "still a bit ... quiet" — 0.19 → 0.24: the pluck
        // is the foreground and it has to sit on top of the triad, not next
        // to it. The filter stays coloured by the world's own `bright`.
        // R59.6 (device): "reduce the pluck volume a bit" — 0.24 → 0.21
        // (staccato 0.16 → 0.14, same ratio): the voice stays in front, but
        // stops pressing.
        // R59.9 (device): "the pluck is too loud — make it 0.7 of current"
        // — 0.21 → 0.147 (staccato 0.14 → 0.098, same ratio), and the
        // cavern echo scales with its source (0.05 → 0.035).
        // R59.11 (device, testing b59.10): "the plucks are still too loud"
        // — one more clean 0.7× step: 0.147 → 0.103 (staccato 0.098 →
        // 0.069, echo 0.035 → 0.024, same ratios). The pluck is a
        // MID-BAND TRANSIENT — the one sound class a phone speaker pushes
        // hardest — so it needs more cutting than the numbers suggest.
        // R59.13 (device): "I'd rather the quieter short pluck stayed at
        // that volume level and the louder one was brought down to the
        // same level" — the staccato (Warden drive) IS the accepted level;
        // the long pluck comes down to meet it: 0.103 → 0.069 (both plucks
        // one level now), echo scales with its source (0.024 → 0.016).
        // th.pluckVol: a per-world pluck-level override (b59.117 candy 0.7 —
        // the device call; defaults 1, the R59.13 one-pluck-level baseline).
        const pv = th.pluckVol != null ? th.pluckVol : 1;
        this._tone({ t: t + swing, type: th.pluck, f0: f, dur: stacc ? 0.22 : (th.pluckDur || 0.9) * dMul, gain: 0.069 * pv, attack: 0.004, filterFreq: Math.round(th.bright * 4), filterQ: 0.5 }, this._musicGain);
        // the cavern echo: per-world probability (th.echo) — circuit and
        // mecha are dry rooms, crystal and space ring far.
        const echoP = th.echo != null ? th.echo : 0.5;
        if (!stacc && Math.random() < echoP)
          this._tone({ t: t + swing + 0.3, type: th.pluck, f0: f, dur: 0.5, gain: 0.016 * pv, attack: 0.01, filterFreq: 1800, filterQ: 0.5 }, this._musicGain); // cavern echo (scales with the pluck: R59.9 ×0.7, R59.11 ×0.7, R59.13 ×0.67, b59.117 pluckVol)
      }
    } catch (e) {}
    this._stepIdx = (idx + 1) % 16;
    if (this._stepIdx === 0) {
      this._barNo++;
      this._pattern = buildBar(this._themeKey, this._tier(), this._barNo, this._tuneVar || 0, this._dens);
      const want = this._prog[Math.floor(this._barNo / 2) % this._prog.length];
      if (want !== this._chordIdx) { this._chordIdx = want; this._setChord(want); }
    }
  }
}

export function createAudio() { return new GameAudio(); }
export default createAudio;
