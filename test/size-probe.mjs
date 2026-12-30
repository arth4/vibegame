// size-probe.mjs — the perceived-size probe (R59.21, device: "the enemy is a
// tiny dot, <5% of the player's body"). The enemy-size test must measure what
// the player SEES, not the hitbox: this runs the REAL draw code (drawPlayer /
// drawEnemy, real skins, real shape tables) against a bounding-box-recording
// canvas mock and reports the extent of every drawn body.
//
// What counts as "the body":
//   IN  — every fill/stroke path the draw code paints (the silhouette,
//         spikes, wings, legs, antennae; the Warden's body at archetype 0).
//   OUT — soft light: the glow sprite (drawImage), the silhouette
//         shadow-bloom (the b45 fuel meter, not the body), the HP bar
//         (skipped at full hp by drawHpBar itself), the Warden's state
//         overlays (telegraph line / charge path / shockwave zone / strike
//         channel — measured in 'chase'), the dash trail, and the swamp
//         firefly's mud pool (a GROUND light — the beetle is the player).
//
// Metric per body: { w, h, girth: min(w,h), d: sqrt(w*h) }.
//   girth — the "is it a dot" dimension (the thinnest extent of the body)
//   d     — overall body size (the side of the equal-area square)
//
// Run directly:  node test/size-probe.mjs   (prints the 20-world table)
// Used by:       test/smoke.mjs Case N (the perceived floors).

import { CFG } from '../js/config.js';
import { makeEnemy } from '../js/entities.js';
import { Renderer, SKINS, NEON_SKIN } from '../js/render.js';

// --- browser stubs (the constructor + glowSprite reach for these) ----------
globalThis.window = globalThis.window || { devicePixelRatio: 1 };
globalThis.document = globalThis.document || {
  createElement: () => ({ width: 64, height: 64, getContext: () => new BBoxCtx() }),
};

const TAU = Math.PI * 2;

// --- affine 2D transform (the draw code save/translate/rotate/scale) ------
const ID = () => [1, 0, 0, 1, 0, 0];
const mMul = (a, b) => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];
const mApply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

// --- the recording canvas ---------------------------------------------------
// Records the points of every fill/stroke path (mapped through the live
// transform stack) and the pad of every stroke (lineWidth/2 — round caps).
// drawImage is the glow-sprite channel → soft light → not the body.
export class BBoxCtx {
  constructor() {
    this.rec = [];          // { pts: [[x,y]...], pad }
    this.stack = [ID()];    // transform stack (save/restore)
    this.paths = [[]];      // path stack (save/restore keeps canvas semantics)
    this.lastPt = null;     // current point for curves
    this.lineWidth = 1;
    this.globalAlpha = 1; this.fillStyle = '#000'; this.strokeStyle = '#000';
    this.lineCap = 'butt'; this.lineJoin = 'miter';
    this.shadowBlur = 0; this.shadowColor = 'transparent';
    this.shadowOffsetX = 0; this.shadowOffsetY = 0;
    this.lineDashOffset = 0;
    this.font = ''; this.textAlign = 'start'; this.textBaseline = 'alphabetic';
  }
  get m() { return this.stack[this.stack.length - 1]; }
  map(p) { return mApply(this.m, p[0], p[1]); }
  // path construction
  beginPath() { this.paths.push([]); this.lastPt = null; }
  moveTo(x, y) { this.lastPt = this.map([x, y]); this.paths[this.paths.length - 1].push(this.lastPt); }
  lineTo(x, y) { this.lastPt = this.map([x, y]); this.paths[this.paths.length - 1].push(this.lastPt); }
  closePath() { }
  arc(x, y, r, a0, a1, ccw) {
    let sweep = a1 - a0;
    if (!ccw) { while (sweep <= 0) sweep += TAU; } else { while (sweep >= 0) sweep -= TAU; }
    const n = Math.max(8, Math.min(256, Math.ceil(Math.abs(sweep) / (TAU / 64))));
    const P = this.paths[this.paths.length - 1];
    for (let i = 0; i <= n; i++) {
      const a = a0 + sweep * (i / n);
      const p = this.map([x + Math.cos(a) * r, y + Math.sin(a) * r]);
      P.push(p);
    }
    this.lastPt = P[P.length - 1];
  }
  ellipse(cx, cy, rx, ry, rot, a0, a1, ccw) {
    let sweep = a1 - a0;
    if (!ccw) { while (sweep <= 0) sweep += TAU; } else { while (sweep >= 0) sweep -= TAU; }
    const n = Math.max(8, Math.min(256, Math.ceil(Math.abs(sweep) / (TAU / 64))));
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const P = this.paths[this.paths.length - 1];
    for (let i = 0; i <= n; i++) {
      const a = a0 + sweep * (i / n);
      const p = this.map([cx + (Math.cos(a) * rx * cr - Math.sin(a) * ry * sr),
        cy + (Math.cos(a) * rx * sr + Math.sin(a) * ry * cr)]);
      P.push(p);
    }
    this.lastPt = P[P.length - 1];
  }
  curveTo(x1, y1, x2, y2, x3, y3, quad) {
    if (!this.lastPt) return;
    const p0 = this.lastPt;
    const A = this.map([x1, y1]), B = this.map([x2, y2]), C = this.map([x3, y3]);
    const P = this.paths[this.paths.length - 1];
    const n = 12;
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t;
      const X = quad
        ? u * u * p0[0] + 2 * u * t * A[0] + t * t * C[0]
        : u * u * u * p0[0] + 3 * u * u * t * A[0] + 3 * u * t * t * B[0] + t * t * t * C[0];
      const Y = quad
        ? u * u * p0[1] + 2 * u * t * A[1] + t * t * C[1]
        : u * u * u * p0[1] + 3 * u * u * t * A[1] + 3 * u * t * t * B[1] + t * t * t * C[1];
      P.push([X, Y]);
    }
    this.lastPt = C;
  }
  bezierCurveTo(x1, y1, x2, y2, x3, y3) { this.curveTo(x1, y1, x2, y2, x3, y3, false); }
  quadraticCurveTo(x1, y1, x2, y2) { this.curveTo(x1, y1, x2, y2, x2, y2, true); }
  rect(x, y, w, h) {
    for (const p of [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]) this.paths[this.paths.length - 1].push(this.map(p));
  }
  // rasterize (path → recorded extent)
  commit(pad) {
    const P = this.paths[this.paths.length - 1];
    if (P.length) this.rec.push({ pts: P, pad });
  }
  fill() { this.commit(0); }
  stroke() { this.commit(this.lineWidth / 2); }
  // immediate draws
  fillRect(x, y, w, h) {
    this.rec.push({ pts: [this.map([x, y]), this.map([x + w, y]), this.map([x + w, y + h]), this.map([x, y + h])], pad: 0 });
  }
  strokeRect(x, y, w, h) {
    this.rec.push({ pts: [this.map([x, y]), this.map([x + w, y]), this.map([x + w, y + h]), this.map([x, y + h])], pad: this.lineWidth / 2 });
  }
  drawImage() { } // glow sprite / halo — soft light, not the body
  clearRect() { }
  fillText() { }
  strokeText() { }
  measureText() { return { width: 0 }; }
  createRadialGradient() { return { addColorStop() { } }; }
  createLinearGradient() { return { addColorStop() { } }; }
  createPattern() { return {}; }
  // state
  save() { this.stack.push(this.m.slice()); this.paths.push([]); }
  restore() {
    if (this.stack.length > 1) this.stack.pop();
    if (this.paths.length > 1) this.paths.pop();
  }
  setTransform(a, b, c, d, e, f) { this.stack[this.stack.length - 1] = [a, b, c, d, e, f]; }
  transform(a, b, c, d, e, f) { this.stack[this.stack.length - 1] = mMul(this.m, [a, b, c, d, e, f]); }
  translate(x, y) { this.stack[this.stack.length - 1] = mMul(this.m, [1, 0, 0, 1, x, y]); }
  rotate(a) { this.stack[this.stack.length - 1] = mMul(this.m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]); }
  scale(x, y) { this.stack[this.stack.length - 1] = mMul(this.m, [x, 0, 0, y, 0, 0]); }
  setLineDash() { }
  getBBox() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const r of this.rec) for (const p of r.pts) {
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
      x0 = Math.min(x0, p[0] - r.pad); y0 = Math.min(y0, p[1] - r.pad);
      x1 = Math.max(x1, p[0] + r.pad); y1 = Math.max(y1, p[1] + r.pad);
    }
    if (!Number.isFinite(x0) || !Number.isFinite(y0)) return null;
    const w = x1 - x0, h = y1 - y0;
    return { w, h, girth: Math.min(w, h), d: Math.sqrt(w * h) };
  }
}

// --- the measurement driver -------------------------------------------------
// Builds a real Renderer pointed at a fresh recording canvas for `theme`.
// `ss` = the screen scale (1 = PC, 1/3 ≈ phone). In production vs tracks ss
// (both = min(1, small/1080)), so the guard sets both.
function makeRenderer(theme, playerAt = { x: 0, y: 400 }, ss = 1) {
  const ctx = new BBoxCtx();
  const canvas = { getContext: () => ctx, width: 1280, height: 720 };
  const game = { theme: 'neon', viewW: 1280, viewH: 720, player: playerAt, wells: [] };
  const r = new Renderer(canvas, game);
  r.ss = ss; r.vs = ss; r.bgTime = 0;
  r.skin = (theme === 'neon') ? NEON_SKIN : SKINS[theme];
  return r;
}

// The player body in `theme` (the world's own segShape, full hp, no blink,
// no trail, facing right at the origin). Measured over a 128-phase sweep of
// the wobble clock (a full 2π covers every sin-based wobble in the file,
// including the bog midge's 24 rad/s wing flap) and kept as the MINIMUM
// extent — the floor holds through the animation (R59.21 QA MAJOR: sparse
// phase samples missed true minima in 5 worlds).
const PHASES = 128;
export function measurePlayer(theme, ss = 1, phases = PHASES) {
  let best = null;
  for (let i = 0; i < phases; i++) {
    const t = TAU * i / phases;
    const r = makeRenderer(theme, { x: 0, y: 400 }, ss);
    r.bgTime = t;
    const p = {
      x: 0, y: 0, radius: CFG.player.radius, facing: 0,
      invuln: 0, absentT: 0, trail: [],
      stats: { ward: 0 }, wardUp: false,
    };
    r.drawPlayer(p, (x) => x, (y) => y, 0, 0.5);
    const m = r.ctx.getBBox();
    if (!m) throw new Error(`size-probe: ${theme} player produced no drawn body`);
    best = best ? (m.d < best.d ? m : best) : m;
  }
  return best;
}

// One enemy kind in `theme` at the world's tune scale. `sc` = tune.scale
// (applyWorldTune: radius/hp × scale). The Warden is tuned the same way —
// spawnWarden calls applyWorldTune (director.js: the ocean's Warden is THE
// GREAT WHITE, bigger + slower), so it is measured at the world's scale too
// (R59.21 QA MAJOR: measuring at sc=1 false-passed the desert at 1.455×).
// Warden is measured in 'chase' at archetype 0 / phase 0 — the body alone,
// no telegraph overlay. The random state (seed, fireCd) is PINNED so the
// numbers are deterministic run-to-run (QA MINOR: a min over random draws
// lands high).
export function measureEnemy(theme, kind, sc, ss = 1, phases = PHASES) {
  let best = null;
  for (let i = 0; i < phases; i++) {
    const t = TAU * i / phases; // sweep both clocks — glow shapes wobble on
    const r = makeRenderer(theme, { x: 0, y: 400 }, ss); // e.t, object
    r.bgTime = t; // shapes on bgTime; one grid covers either (no shape
                  // mixes the two)
    const e = makeEnemy(kind, 0, 0, 1);
    e.radius *= sc; e.hp *= sc; e.maxHp *= sc;
    // b59.140 (1:1): rScale is the boss's OWN mass — applyWorldTune multiplies
    // the Warden's radius by tune.rScale (swamp 1.6, desert 2.16, …) and that
    // is now what the drawn body reads (the draw multipliers moved into the
    // sim). The probe must measure what the sim actually spawns, or N.2 reads
    // the pre-1:1 size (the desert scorpion false-failed: 142 vs floor 145).
    if (e.boss) {
      const rs = ((CFG.themes.worlds[theme] || {}).tune || {}).rScale || 1;
      e.radius *= rs;
    }
    e.t = t; e.angle = 0; e.hitFlash = 0; e.burnT = 0;
    e.seed = 1.2345; e.fireCd = 1.5; // pinned (fireCd 1.5 → ready 0 = min mouth)
    if (e.boss) { e.state = 'chase'; e.stateT = 9; e.phase = 0; e.arch = 0; }
    r.drawEnemy(e, 0, 0, 0, 0);
    const m = r.ctx.getBBox();
    if (!m) throw new Error(`size-probe: ${theme} ${kind} produced no drawn body`);
    best = best ? (m.d < best.d ? m : best) : m;
  }
  return best;
}

const ENEMY_KINDS = ['mote', 'dart', 'husk', 'spitter'];

// The full table: every active world, player + the 4 basic kinds + the
// Warden, at each world's own tune scale.
export function measureAll(ss = 1, phases = PHASES) {
  const rows = [];
  for (const w of CFG.themes.active) {
    const sc = ((CFG.themes.worlds[w] || {}).tune || {}).scale || 1;
    const row = { world: w, scale: sc, player: measurePlayer(w, ss, phases) };
    for (const k of ENEMY_KINDS) row[k] = measureEnemy(w, k, sc, ss, phases);
    // R59.21 QA MAJOR: the Warden IS tune-scaled (spawnWarden →
    // applyWorldTune: radius × sc) — measure it at the world's scale.
    row.warden = measureEnemy(w, 'warden', sc, ss, phases);
    rows.push(row);
  }
  return rows;
}

// b59.28 (scale-invariance guard, device: "the warden does not adhere to
// the strict rule… did this test fail?"). The R59.21 floors are RELATIVE
// and were tuned at PC scale; the b57 phone head-floor (draw-only, active
// only at S ≲ 0.48) drew the player 1.4-1.9× bigger at phone scale — the
// floors held at PC scale and FAILED on device (the circuit's CPU: 1.92×
// at S=1, 1.39× at S=1/3). Since the b57 clamp was retired in favour of
// one global player drawScale (screen-independent), every drawn size must
// scale EXACTLY with screen scale:
//   1. the player's extent × S is the same at every scale, and
//   2. the two floor ratios (smallest enemy / player, Warden / player)
//      are stable across scales.
// Constant-px line-width floors (Math.max(0.75, w·S)) drift the numbers a
// few % at phone scale — `tol` absorbs that and still catches a b57-class
// screen-dependent size (a 40-90% inflation) by a wide margin.
export function scaleInvarianceGuard(rows1, { ss = 1 / 3, phases = 32, tol = 0.12 } = {}) {
  const fails = [];
  for (const r1 of rows1) {
    const { world: w, scale: sc, player: p1 } = r1;
    const minE1 = ENEMY_KINDS.map((k) => r1[k]).reduce((a, b) => (b.d < a.d ? b : a));
    const ratio1 = minE1.d / p1.d, ward1 = r1.warden.d / p1.d;
    const p = measurePlayer(w, ss, phases);
    const kinds = ENEMY_KINDS.map((k) => measureEnemy(w, k, sc, ss, phases));
    const minE = kinds.reduce((a, b) => (b.d < a.d ? b : a));
    const ward = measureEnemy(w, 'warden', sc, ss, phases);
    const ratio3 = minE.d / p.d, ward3 = ward.d / p.d;
    // 1. the player must scale exactly with S (extent × S is constant)
    const pdrift = Math.abs(p.d / ss - p1.d) / p1.d;
    if (pdrift > tol) fails.push(`${w}: player extent drifts ${pdrift.toFixed(2)} across scales (S=1 d ${p1.d.toFixed(1)} vs S=${ss} d ${p.d.toFixed(1)}×S — a screen-dependent draw size)`);
    // 2. the floor ratios must be stable (the floors hold at phone scale
    //    if they hold at PC scale)
    const rdrift = Math.abs(ratio3 - ratio1) / ratio1;
    if (rdrift > tol) fails.push(`${w}: enemy/player size ratio drifts ${rdrift.toFixed(2)} across scales (${ratio1.toFixed(2)} → ${ratio3.toFixed(2)})`);
    const wdrift = Math.abs(ward3 - ward1) / ward1;
    if (wdrift > tol) fails.push(`${w}: Warden/player size ratio drifts ${wdrift.toFixed(2)} across scales (${ward1.toFixed(2)} → ${ward3.toFixed(2)})`);
  }
  return fails;
}

// --- the table (run directly) ----------------------------------------------
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('\\').join('/'))) {
  const rows = measureAll();
  const f = (m) => m ? `${m.w.toFixed(0)}x${m.h.toFixed(0)}/g${m.girth.toFixed(0)}/d${m.d.toFixed(0)}` : '-';
  for (const r of rows) {
    console.log(`${r.world.padEnd(9)} sc${String(r.scale).padStart(4)}  P ${f(r.player).padEnd(17)}` +
      `  mote ${f(r.mote).padEnd(15)}` +
      `  dart ${f(r.dart).padEnd(15)}` +
      `  husk ${f(r.husk).padEnd(15)}` +
      `  spit ${f(r.spitter).padEnd(15)}` +
      `  W  ${f(r.warden)}`);
    const kinds = ENEMY_KINDS.map((k) => ({ k, ...r[k] }));
    const minG = kinds.reduce((a, b) => (b.girth < a.girth ? b : a));
    const minD = kinds.reduce((a, b) => (b.d < a.d ? b : a));
    console.log(`           min enemy: ${minG.k} (girth ${minG.girth.toFixed(1)}, d ${minG.d.toFixed(1)})` +
      ` | vs player: girth ratio ${(minG.girth / r.player.girth).toFixed(2)}, d ratio ${(minD.d / r.player.d).toFixed(2)}` +
      ` | warden d / player d = ${(r.warden.d / r.player.d).toFixed(2)}`);
  }
  const guardFails = scaleInvarianceGuard(rows, { phases: 64 });
  if (guardFails.length) {
    console.log(`\nSCALE GUARD FAILURES:`);
    for (const f of guardFails) console.log(`  - ${f}`);
    process.exitCode = 1;
  } else {
    console.log(`\nscale guard: all ${rows.length} worlds scale-invariant (player extent × S and both floor ratios stable at S=1/3, ±12%)`);
  }
  console.log(`\ngirth = thinnest extent (the "is it a dot" dim); d = sqrt(w*h) (overall body size).`);
}
