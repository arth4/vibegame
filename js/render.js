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

// Signature beats (R40): one ambient motion per world — the thing that makes
// a world a PLACE (FE: "no beat, no ship"). Screen-space like BG_MOTES:
// seeded once per theme at load, position a pure function of bgTime (no
// per-frame state, no sim, pauses with the game). Whisper band per the R37
// wall budget: every point/stroke peak measured <= the wall's phone peak
// 6.95 ΔL. No bob, no sparkle, no bright core — never pickup-shaped.
// neon has no beat: the original cave stays exactly as shipped.
const BEATS = {
  // Seed fns take util.rand (two-arg: r(a, b)); zero-arg calls are NaN
  // (QA R40 blocker — the beats were silently dead on every world).
  // Ember — embers RISING off the coal floor: 10-22 px/s up, 0.8-2 s flicker.
  ember: {
    n: 22, color: '#ff9e3d',
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: r(0, 1) * 4 - 2, vy: -(10 + r(0, 1) * 12),
      r: 2.5 + r(0, 1) * 2, a: 0.016 + r(0, 1) * 0.02, fl: 0.5 + r(0, 1) * 0.8, ph: r(0, 1) * TAU }),
  },
  // Frost — glinting crystals FALLING: 28-50 px/s, sharp ^6 glint once per
  // 4-10 s (gl is the half-period: sin(π·t/gl)) + a 5-8 px motion streak
  // (a shard, not a dot).
  frost: {
    n: 20, color: '#bfe4ff',
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: r(0, 1) * 4 - 2, vy: 28 + r(0, 1) * 22,
      a: 0.012 + r(0, 1) * 0.010, gl: 2 + r(0, 1) * 3, ph: r(0, 1) * TAU }),
  },
  // Abyss — plankton SINKING out of the deep (4-11 px/s) + the deep pulse:
  // a 12 s radial brightness breathing at screen center.
  abyss: {
    n: 26, color: '#6fe8d8', pulse: { period: 12, base: 0.012 },
    make: (r) => ({ x: r(0, 1), y: r(0, 1), vx: r(0, 1) * 5 - 2.5, vy: 4 + r(0, 1) * 7,
      r: 1.0 + r(0, 1) * 0.8, a: 0.012 + r(0, 1) * 0.008, fl: 0.05 + r(0, 1) * 0.08, ph: r(0, 1) * TAU }),
  },
  // Inkwell — ink wisps: 7 long thin tendrils crossing the study at 3-7 px/s,
  // tail trailing the head on a sine, slow per-wisp opacity breath.
  // vy: 0 — horizontal drift only (the shared wrap formula reads b.vy;
  // a missing key made every wisp py NaN, QA R40 blocker 2).
  inkwell: {
    n: 7, color: '#8f8fd8',
    make: (r) => ({ x: r(0, 1), y: 0.12 + r(0, 1) * 0.76, vx: 3 + r(0, 1) * 4, vy: 0,
      len: 60 + r(0, 1) * 70, amp: 6 + r(0, 1) * 8, k: 0.025 + r(0, 1) * 0.025,
      wf: 0.5 + r(0, 1) * 0.5, w: 1.3, a: 0.024 + r(0, 1) * 0.010, bf: 0.08 + r(0, 1) * 0.1, bph: r(0, 1) * TAU }),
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
const SKINS = {
  neon: {}, // the original cave: an empty skin means every fallback below
  ember: {
    player: { body: '#ff7a2f', core: '#ffd166', heart: '#fff3d6', head: '#fff8e7' },
    enemy: { mote: '#ffb347', dart: '#ff8c42', husk: '#e85d2a', spitter: '#ff9e3d' },
    // R40 Art fix: the R39 ring (hue 20°, L255 9.9) measured ΔL −1.3 vs the
    // Warden's own red glow — a band with no edge. Mineral-vein teal keeps
    // the dark-ring tell (ΔL −50 below the body) with a 158° hue break.
    warden: { spore: '#ff8a4a', ring: '#2f5a4a', void: '#12241d' },
    proj: '#ffcf6e',
    mote: '#ffd98c',
  },
  // R40 (Art spec, probe-verified): in every world the only warm light is
  // the player (+ universal red Warden) — "warm = you" survives the campaign.
  frost: {
    player: { body: '#ffc94d', core: '#fff0b3', heart: '#fff7e0', head: '#fffdf4' },
    enemy: { mote: '#6fd2ff', dart: '#8fffe8', husk: '#96a4ff', spitter: '#c07fff' },
    warden: { spore: '#9fd8ff', ring: '#31587e', void: '#101f30' },
    proj: '#ffdf8f',
    mote: '#cfeaff',
  },
  abyss: {
    player: { body: '#ffd36a', core: '#fff3c4', heart: '#fff6d8', head: '#ffffff' },
    enemy: { mote: '#4fd2ff', dart: '#66ffd8', husk: '#7f9dff', spitter: '#a87fe8' },
    warden: { spore: '#7fe8d0', ring: '#5a4a7e', void: '#2a2140' },
    proj: '#ffd98a',
    mote: '#8fe8d0',
  },
  inkwell: {
    player: { body: '#ffd166', core: '#fff1c0', heart: '#fff7e2', head: '#fffdf4' },
    enemy: { mote: '#9678e6', dart: '#6d8dff', husk: '#be5ae6', spitter: '#d86fce' },
    warden: { spore: '#b48fff', ring: '#5c4488', void: '#241a38' },
    proj: '#f5d97a',
    mote: '#e8d9a8',
  },
};

// Cavern-wall texture: two 256px tiles, precomputed ONCE and tiled in
// drawBackground with slow camera parallax (per frame: drawImage only).
// R38 (b37: "just octagon looking things… I was thinking more
// mandelbrot-esque"): the motifs are real fractal coastlines.
//   Motif A (whisper, fine, z 0.06): Julia c=-0.8+0.156i — a filament
//   web around a small bulb body (~17% interior, faintly filled): fine
//   dendritic texture at background scale, never pickup-shaped.
//   Motif B (visible read, coarse, z 0.12): Mandelbrot seahorse-valley
//   zoom — the classic spiral-arm coast view.
// Each tile is a 128x128 fractal quadrant ping-pong-mirrored into 256px
// (tile[y,x] = f(min(x,255-x), min(y,255-y))): the edge value is f(0) on
// both sides, so the wrap step across a seam is EXACTLY 0 — seamless by
// construction, no content ever cut (R27's edge-safety rule, generalized).
// Brightness: only a thin near-boundary band (the "coast") glows — a
// Gaussian peak in the smooth escape iter; the set interior is a faint
// flat fill. Probe-verified at CFG 0.03/0.04 (kept): phone peak ΔL 6.95
// (R37 ceiling 9.1), PC peak 4.89 (ceiling 6.1), PC grains (ΔL≥4, ≥8px)
// 0-2 across parallax offsets (R37: 0; b19's "pattern you notice" line).
// Findable, not noticeable-as-a-pattern.
function makeFractalTiles() {
  const S = 256, Q = 128;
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
  // Quadrant view → ping-pong-mirrored 256px tile, per-pixel alpha baked
  // into the fixed cool fill (the R27 palette; hue locked, alpha only).
  const buildTile = (view, rgb, fill, amp, vstar, sigma) => {
    const q = new Float32Array(Q * Q);
    const step = view.scale / (Q - 1);
    for (let py = 0; py < Q; py++) {
      const im = view.cy + (py - (Q - 1) / 2) * step;
      for (let px = 0; px < Q; px++) {
        const re = view.cx + (px - (Q - 1) / 2) * step;
        q[py * Q + px] = view.julia
          ? smooth(re, im, view.cx2, view.cy2, view.it) // Julia: z0=point, c fixed
          : smooth(0, 0, re, im, view.it);               // Mandelbrot: z0=0, c=point
      }
    }
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(S, S);
    const d = img.data;
    for (let y = 0; y < S; y++) {
      const my = Math.min(y, S - 1 - y);
      for (let x = 0; x < S; x++) {
        const a = alphaOf(q[my * Q + Math.min(x, S - 1 - x)], fill, amp, vstar, sigma);
        const o = (y * S + x) * 4;
        d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2];
        d[o + 3] = Math.round(a * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
    return cv;
  };
  // A: Julia whisper — coast 0.30 ≈ phone peak ΔL 2.3 (below the ΔL≥4 grain
  // line on every device; texture, never a pickup — R27's budget swap).
  const tileA = buildTile({ cx: 0, cy: 0, scale: 2.0, cx2: -0.8, cy2: 0.156, it: 100, julia: true },
    [143, 180, 255], 0.05, 0.30, 45, 5);
  // B: Mandelbrot seahorse valley — the visible read. Coast 0.55 ≈ phone
  // peak ΔL 5.48 / PC 3.60: in R37's "findable" band, under the b19 line.
  const tileB = buildTile({ cx: -0.745, cy: 0.16, scale: 0.20, it: 160 },
    [150, 168, 240], 0.06, 0.55, 55, 6);
  return [tileA, tileB];
}

export class Renderer {
  constructor(canvas, game) {
    this.canvas = canvas;
    this.game = game;
    this.ctx = canvas.getContext('2d');
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.bgTime = 0; // background clock; undefined made frame 1 NaN (mote twinkle)
    this.fractals = null; // wall-texture tiles, built lazily on first draw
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
    this.skin = SKINS[g.theme] || {}; // portal acts (R39): the world you're in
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

    // XP motes — dim pale-green dots (skinned: the world's own light)
    const S = this.ss;
    const moteC = this.skin.mote || '#b6ff9e';
    for (const m of g.motes) {
      if (!vis(m.x, m.y)) continue;
      const x = sx(m.x), y = sy(m.y) + Math.sin(m.bob) * 2 * S;
      this.glow(x, y, m.radius * 3, moteC, 0.3);
      this.core(x, y, 2, moteC);
    }

    // Player projectiles — warm gold streaks (yours: fast, sharp; skinned)
    const projC = this.skin.proj || null;
    for (const p of g.projectiles) {
      if (!vis(p.x, p.y)) continue;
      const x = sx(p.x), y = sy(p.y);
      const ang = Math.atan2(p.vy, p.vx);
      const r = p.radius * S;
      const gs = glowSprite(projC || p.color);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.95;
      ctx.translate(x, y); ctx.rotate(ang); ctx.scale(1.8, 0.85);
      ctx.drawImage(gs, -r * 3.4, -r * 3.4, r * 6.8, r * 6.8);
      ctx.restore();
      this.core(x, y, r * (p.crit ? 1.15 : 0.9), '#ffffff');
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

    // The descent portal (R39): opened on a Warden's death — a gate, not a
    // pickup (no core, no bob; counter-rotating arcs). Theme-neutral cool
    // white: the descent belongs to every world, not to one of them.
    if (g.portal) {
      const px = sx(g.portal.x), py = sy(g.portal.y);
      const grow = Math.min(1, g.portal.t / 0.6);
      const R = CFG.portal.r * S * (0.4 + 0.6 * grow);
      const spin = this.bgTime * 1.2;
      ctx.globalCompositeOperation = 'lighter';
      this.glow(px, py, R * 2.2, '#9fd8ff', 0.25 * grow);
      ctx.strokeStyle = withAlpha('#cfeaff', (0.5 + 0.3 * Math.sin(this.bgTime * 3)) * grow);
      ctx.lineWidth = Math.max(1.5, 4 * S);
      ctx.beginPath(); ctx.arc(px, py, R, spin, spin + 4.4); ctx.stroke();
      ctx.beginPath(); ctx.arc(px, py, R * 0.82, -spin * 1.3, -spin * 1.3 + 3.6); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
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

  drawBackground(W, H, camX, camY) {
    const ctx = this.ctx;
    const g = this.game;
    const cx = W / 2, cy = H / 2;

    // Cave base: a themed world (R39) owns its own cave — no per-depth ramp,
    // no depth-9 tint (the world IS the identity; the descent flash + toast
    // sell the transition). Neon keeps the original behavior: the biome tint
    // shifts hue as you descend, t = 0 at depth 1 (byte-identical base).
    const tw = CFG.themes.worlds[g.theme];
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

    // per-depth ambient tint
    const dc = g.depthColor();
    grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.55);
    grad.addColorStop(0, withAlpha(dc, 0.09));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);

    // Cavern-wall fractal texture: two precomputed tiles tiled with slow
    // camera parallax — z slower than every mote (0.06/0.12 < 0.15), so this
    // is the deep wall, not the midground. Layer A drifts; layer B is static
    // (a counter-rotation was cut: at 0.018 alpha it was never seen — FE).
    // Scaled by bs like the motes (R26 phone parity); alpha from CFG.bg —
    // far below the motes, so it never reads as pickups.
    // R37 (the "empty background" report): the floor is 0.5, not 0.25 — at
    // 0.25 the tile features were sub-pixel on screen. `vis` is the
    // small-screen compensation (×1.5 at the 360px band, ×1.0 on PC):
    // small screens lose contrast + AA coverage, so the wall's alpha pays
    // for it the way the text floors do.
    const bs = Math.max(0.5, Math.min(1, W / 1920));
    const vis = 1 + (1 - bs);
    if (!this.fractals) this.fractals = makeFractalTiles();
    const [tileA, tileB] = this.fractals;
    ctx.globalCompositeOperation = 'lighter';
    {
      const sA = 440 * bs;
      const ox = ((camX * 0.06 + this.bgTime * 5) % sA + sA) % sA;
      const oy = ((camY * 0.06 + this.bgTime * 3.2) % sA + sA) % sA;
      ctx.globalAlpha = CFG.bg.fractalA * vis;
      const nx = Math.ceil(W / sA) + 1, ny = Math.ceil(H / sA) + 1;
      for (let ix = 0; ix < nx; ix++)
        for (let iy = 0; iy < ny; iy++)
          ctx.drawImage(tileA, ix * sA - ox, iy * sA - oy, sA, sA);

      const sB = 640 * bs;
      const oxB = ((camX * 0.12) % sB + sB) % sB;
      const oyB = ((camY * 0.12) % sB + sB) % sB;
      ctx.globalAlpha = CFG.bg.fractalB * vis;
      const nxB = Math.ceil(W / sB) + 1, nyB = Math.ceil(H / sB) + 1;
      for (let ix = 0; ix < nxB; ix++)
        for (let iy = 0; iy < nyB; iy++)
          ctx.drawImage(tileB, ix * sB - oxB, iy * sB - oyB, sB, sB);
    }
    ctx.globalAlpha = 1;

    // parallax motes. Screen-space, so they must scale with the screen (bs)
    // to keep their PC subtlety on phones (playtest b19: "the background
    // dots are much too big" — they were 5x more prominent at 360px than
    // 1920px). Dimmed further at b26: with the world sprites now at PC
    // fraction the dots read as foreground noise and get confused with
    // pickups/enemies (playtest: "make the background dots a little dimmer").
    // R37: radius floored at 2.8 (pre-ss) so the smallest mote is a soft
    // ~2px dust disc on the 360px band instead of a 1px hard dot; alpha pays
    // the same `vis` compensation. PC (bs=1) is the b26-tuned state.
    for (const m of BG_MOTES) {
      const px = ((m.x * W - camX * m.z) % W + W) % W;
      const py = ((m.y * H - camY * m.z) % H + H) % H;
      const tw = 0.4 + 0.6 * Math.abs(Math.sin(this.bgTime * 0.8 + m.tw));
      this.glow(px, py, Math.max(m.r * 4 * bs, 2.8), '#8fb4ff', 0.065 * tw * m.z * 2 * vis);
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
        const pc = mixHex(hslHex(tw.hue, 0.9, 0.62), '#000000', 0.6);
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
          ctx.lineWidth = Math.max(1, 1.4 * bs);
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
        } else { // ember / abyss: soft rising/sinking speck
          const fl = 0.5 + 0.5 * Math.sin(this.bgTime * b.fl * TAU + b.ph);
          this.glow(px, py, Math.max(b.r * bs, 1.5), beat.color, b.a * (0.4 + 0.6 * fl) * vis);
        }
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    grad = ctx.createRadialGradient(cx, cy, Math.min(W, H) * 0.3, cx, cy, Math.max(W, H) * 0.75);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.55)');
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
    const bodyC = dimT > 0.01 ? mixHex(pBody, '#43536e', dimT) : pBody;
    const coreC = dimT > 0.01 ? mixHex(pCore, '#5b6b8c', dimT) : pCore;
    const heartC = dimT > 0.01 ? mixHex(pHeart, '#43536e', dimT) : pHeart;
    const headC = dimT > 0.01 ? mixHex(pHead, '#6f7f9f', dimT) : pHead;
    if (dimT > 0.01) {
      ga *= 1 - 0.55 * dimT;                                 // the halo recedes ~half
      ga *= 0.82 + 0.18 * Math.sin(this.bgTime * 13.0);      // the gutter (5× the vignette's 2.6 rad/s — one shared 2.42s period, no beating)
    }
    for (const t of p.trail) {
      const x = sx(t.x), y = sy(t.y);
      this.glow(x, y, p.radius * 3 * beacon * gl, bodyC, Math.max(0, t.life / 0.35) * 0.5 * ga);
    }
    const x = sx(p.x), y = sy(p.y);
    const inv = p.invuln > 0 && Math.floor(performance.now() / 60) % 2 === 0;
    const bodyA = inv ? 0.4 : 1;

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
      this.glow(bx, by, r * 3.4 * beacon * gl, bodyC, Math.min(1, bodyA * (0.9 - i * 0.16) + streakMult * 0.25) * ga);
      ctx.globalAlpha = bodyA;
      this.core(bx, by, r * 0.9, i === 0 ? coreC : bodyC);
      ctx.globalAlpha = 1;
    }
    this.glow(x, y, p.radius * 2.2 * beacon * gl, heartC, bodyA * ga);
    ctx.globalAlpha = bodyA;
    this.core(x + fx * p.radius * 0.4, y + fy * p.radius * 0.4, p.radius * 0.5, headC);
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

    this.glow(x, y, r * (e.kind === 'warden' ? 3.4 : 3.1), color, (e.blind ? 0.5 : 0.95) * ph);

    switch (e.kind) {
      case 'mote': {
        const pulse = 1 + 0.1 * Math.sin(e.t * 5);
        this.core(x, y, r * 0.7 * pulse, '#ffffff');
        // short wobble tail
        for (let i = 1; i <= 2; i++) {
          const tx = x - Math.cos(e.angle) * i * 5 * S + Math.sin(e.t * 4 + i) * 2 * S;
          const ty = y - Math.sin(e.angle) * i * 5 * S + Math.cos(e.t * 4 + i) * 2 * S;
          this.glow(tx, ty, 4, color, 0.4 - i * 0.15);
        }
        break;
      }
      case 'dart': {
        ctx.save(); ctx.translate(x, y); ctx.rotate(e.angle);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(r * 1.3 * S, 0); ctx.lineTo(-r * 0.8 * S, r * 0.7 * S); ctx.lineTo(-r * 0.8 * S, -r * 0.7 * S);
        ctx.closePath(); ctx.fill();
        ctx.restore();
        break;
      }
      case 'husk': {
        const rot = e.t * 0.16;
        this.core(x, y, r * 0.7, '#ffffff');
        ctx.strokeStyle = withAlpha(color, 0.9);
        ctx.lineWidth = Math.max(0.75, 2.5 * S);
        this.poly(x, y, r * 1.15, 6, rot); ctx.stroke();
        // cracked core
        ctx.strokeStyle = withAlpha(color, 0.6);
        ctx.lineWidth = Math.max(0.5, 1.5 * S);
        ctx.beginPath(); ctx.moveTo(x - r * 0.4 * S, y - r * 0.3 * S); ctx.lineTo(x, y + r * 0.2 * S); ctx.lineTo(x + r * 0.4 * S, y - r * 0.2 * S); ctx.stroke();
        break;
      }
      case 'spitter': {
        const rot = e.angle;
        this.core(x, y, r * 0.6, '#ffffff');
        ctx.strokeStyle = withAlpha(color, 0.9);
        ctx.lineWidth = Math.max(0.75, 2 * S);
        this.poly(x, y, r * 1.05, 4, rot); ctx.stroke();
        // mouth node brightens before firing
        const ready = Math.max(0, 1 - (e.fireCd - 0.4) / 0.6);
        const mx = x + Math.cos(e.angle) * r * 0.9 * S, my = y + Math.sin(e.angle) * r * 0.9 * S;
        this.glow(mx, my, r * (0.5 + ready * 0.8), color, 0.5 + ready * 0.5);
        this.core(mx, my, r * 0.28 * (0.8 + ready * 0.6), '#ffffff');
        break;
      }
      case 'warden': {
        // 8 slow-rotating spikes
        const spR = r * (1.25 + tele * 0.35) * S;
        const spIn = r * 1.05 * S;
        ctx.strokeStyle = withAlpha(color, 0.9 * ph);
        ctx.lineWidth = Math.max(1, 4 * S);
        for (let i = 0; i < 8; i++) {
          const a = e.t * 0.5 + (i / 8) * TAU;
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

    if (e.hitFlash > 0) this.glow(x, y, r * 2.2, '#ffffff', e.hitFlash * 0.8);

    if (e.hp < e.maxHp && e.kind !== 'mote' && e.kind !== 'dart' && this.game.viewW >= 700) {
      const w = r * 2 * S, frac = Math.max(0, e.hp / e.maxHp), bh = Math.max(2, 4 * S);
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(x - w / 2, y - r * S - 12 * S, w, bh);
      ctx.fillStyle = color;
      ctx.fillRect(x - w / 2, y - r * S - 12 * S, w * frac, bh);
    }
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
