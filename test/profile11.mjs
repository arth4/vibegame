// profile11.mjs — the d11 slowdown, as a STANDING scenario + profiler.
// Player report (b59.178, 2027-01-02): "starting to get noticeable slow
// down" at depth 11 of a 40-minute run, LV67, build: Split Shot max,
// Homing (Seeker) max, some Scorch, the Emberwake fire-trail deep card,
// Friend. The log pinned the shape: d11 = Blackboard, LV67.
//
// Run:  "<node>" test/profile11.mjs [depth=11]
//
// What it does:
//   1. Builds the REAL game and the REAL build through the real pick paths
//      (chooseMutation / chooseApex / chooseDeep — the auto-save's replay
//      log is the same data, so the deck is the game's own).
//   2. Sets the scenario from the log: depth 11, Blackboard (the run's d11
//      world), level 67, a live Warden (the heartbeat's own door) and the
//      depth-11 swarm, scripted movement with a dash cadence so the
//      Emberwake trail fires like a real run.
//   3. Measures update() per frame (warmup 5s, sample 20s): avg / p50 /
//      p95 / p99 / max, the entity counts that drive it, and a 10s/10s
//      drift split (accumulation check).
//   4. Ablates: no projectiles / no Warden / depth-1 baseline — so the
//      cost is ATTRIBUTED, not guessed. Per-method wrappers (projectile-
//      collide, contacts, firing, companions, damage) give the split
//      inside the full run.
//
// It is a MEASUREMENT tool: no asserts, it prints. Keep the scenario in
// sync with the player's build when it changes (the deck block below is
// the one place to edit).
import { Game } from '../js/game.js';
import { CFG } from '../js/config.js';
import { MUTATIONS, DEEP_CARDS } from '../js/mutations.js';

const D = Number(process.argv[2] || 11);
const now = () => Number(process.hrtime.bigint()) / 1000; // microseconds, float64 (exact to hours)

function makeGame() {
  const g = new Game();
  g.setCamera(1280, 720);
  g.on('gameover', () => { /* the profile runs blind to death (HP hardened) */ });
  return g;
}

// --- the build (the player's, from the b59.178 report) -------------------
// Split Shot ×8 (the fan — every bullet in the volley), Seeker Bolt ×8
// (every bullet homes), Scorch ×3 ("some burn"), Friend ×5, Emberwake
// (the deep's fire trail). The 8th pick of a max-8 card opens the apex
// branch — resolve it (index 0 keeps the profile deterministic).
const DECK = [
  ['split', 8], ['seeker', 8], ['scorch', 3], ['friend', 5],
];
function buildDeck(g) {
  for (const [id, n] of DECK) {
    const m = MUTATIONS.find((x) => x.id === id);
    for (let i = 0; i < n; i++) {
      g.pendingLevels = 1; g.levelUpOptions = [m]; g.mode = 'levelup';
      g.chooseMutation(0);
      if (g.mode === 'apex') g.chooseApex(0);
    }
  }
  // Emberwake — the deep's own pick path (one commitment).
  const ew = DEEP_CARDS.find((c) => c.id === 'emberwake');
  g.mode = 'deepchoice'; g.deepOffer = [ew]; g.chooseDeep(0);
}

// The rest of the way to 67: real level steps, real rolls, arbitrary safe
// picks (the player's other cards are unknown and performance-neutral:
// the load is the fan + homing + the burn + the trail).
// grantLevel() queues the pick; the mode flip happens in checkLevel() on the
// NEXT update, so the picks are resolved in the run loop (like the game).
function levelTo(g, lv) {
  while (g.player.level < lv) g.grantLevel();
}

function scenario(g, theme, depth) {
  g.theme = theme; // the run's route: Blackboard is d11, Neon Cave is d1
  g.depth = depth;
  g.recomputeScale();
  buildDeck(g);
  levelTo(g, 67);
  const p = g.player;
  p.maxHp = 1e5; p.hp = 1e5; p.xpNext = 1e9; // 20s of steady state: no death, no level creep
  g.glow = g.glowCap();       // the friend is summoned at the first tick
}

function input(g, i, t) {
  const a = t * 0.9;
  const vx = Math.cos(a), vy = Math.sin(a * 1.7);
  g.input.right = vx > 0.15; g.input.left = vx < -0.15;
  g.input.down = vy > 0.15; g.input.up = vy < -0.15;
  g.input.dash = i % 90 < 3; // a dash every ~1.5s: the trail is a regular feature
}

function counts(g) {
  return {
    enemies: g.enemies.length,
    projectiles: g.projectiles.length,
    eProj: g.enemyProjectiles.length,
    particles: g.particles.length,
    arcs: g.arcs.length,
    motes: g.motes.length,
    embers: g.dashEmbers.length,
    pools: (g.pools || []).length,
    chill: g.chillZones.length,
    burns: g.burnLines.length,
  };
}

function stats(a) {
  if (!a.length) return { avg: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const s = a.slice().sort((x, y) => x - y);
  const q = (f) => s[Math.min(s.length - 1, Math.floor(s.length * f))];
  return { avg: s.reduce((n, v) => n + v, 0) / s.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: s[s.length - 1] };
}
const fmt = (ms) => `${ms.toFixed(2)}ms`;

// Per-method timers (the split inside the full run). The inline loops of
// update() (the enemy pass, the torus wrap, the burn ticks) are the
// "inline remainder" = total − (sum of the wrapped calls).
function wrap(g, name) {
  const o = g[name].bind(g);
  g[name] = (x) => { const t0 = now(); const r = o(x); METHOD_MS[name] = (METHOD_MS[name] || 0) + (now() - t0) / 1000; return r; };
}
const METHOD_MS = {};

function run(label, opts) {
  const WARM = 300, SAMPLE = 1200; // 5s + 20s at 1/60
  const theme = opts.depth1 ? 'neon' : 'numbers';
  const depth = opts.depth1 ? 1 : D;
  const g = makeGame();
  g.start(); // the run begins (smoke's cases do the same)
  scenario(g, theme, depth);
  // The d11 cycle has two phases: the SWARM phase (no Warden, the field at
  // maxConcurrent) and the FIGHT phase (Warden alive, the field cleared on
  // its arrival, the arena). Both are measured, like the run.
  if (opts.warden) g.depthTimer = CFG.depth.every - 0.01; // the heartbeat's own door
  if (!opts.baseline) for (const m of ['projectileCollide', 'handleContacts', 'updateFiring', 'updateCompanions', 'damageEnemy', 'updateWard']) wrap(g, m);
  const frame = 1 / 60;
  const ms = [];
  const modes = {};
  const cSum = { enemies: 0, projectiles: 0, eProj: 0, particles: 0, arcs: 0, motes: 0, embers: 0, pools: 0, chill: 0, burns: 0 };
  const cPeak = { ...cSum };
  let i = 0;
  for (let f = 0; f < WARM + SAMPLE; f++) {
    input(g, i, i * frame);
    if (opts.noProj) g.projectiles = [];
    if (g.mode === 'deepchoice') g.chooseDeep(0); // the deep's offer doesn't pause the profile
    if (g.mode === 'levelup') g.chooseMutation((Math.random() * g.levelUpOptions.length) | 0); // the queued picks (the build phase's 66)
    if (g.mode === 'apex') g.chooseApex(0);
    if (g.portals.length && !g.bossAlive()) { // a Warden died: pin the scenario back at the pinned depth
      g.descendPortal(g.portals[0]);
      g.theme = theme; g.depth = depth; g.recomputeScale();
      g.depthTimer = CFG.depth.every - 0.01;
    }
    const t0 = now();
    g.update(frame);
    ms.push((now() - t0) / 1000);
    modes[g.mode] = (modes[g.mode] || 0) + 1;
    if (f >= WARM) {
      const c = counts(g);
      for (const k in cSum) { cSum[k] += c[k]; if (c[k] > cPeak[k]) cPeak[k] = c[k]; }
    }
    i++;
  }
  console.log('  modes  : ' + Object.entries(modes).map(([k, v]) => `${k} ${v}`).join('  ') + `  (pendingLevels ${g.pendingLevels}, hp ${(g.player.hp / 1000).toFixed(0)}k)`);
  const s = stats(ms.slice(WARM));
  const first = stats(ms.slice(WARM, WARM + 600)), last = stats(ms.slice(WARM + 600));
  console.log(`\n${label}`);
  console.log(`  update(): avg ${fmt(s.avg)}  p50 ${fmt(s.p50)}  p95 ${fmt(s.p95)}  p99 ${fmt(s.p99)}  max ${fmt(s.max)}   (first10s p95 ${fmt(first.p95)} → last10s p95 ${fmt(last.p95)})`);
  const mean = (k) => (cSum[k] / SAMPLE).toFixed(1);
  console.log(`  avg  : enemies ${mean('enemies')}  projectiles ${mean('projectiles')}  eProj ${mean('eProj')}  particles ${mean('particles')}  arcs ${mean('arcs')}  motes ${mean('motes')}  embers ${mean('embers')}`);
  console.log(`  peak : enemies ${cPeak.enemies}  projectiles ${cPeak.projectiles}  eProj ${cPeak.eProj}  particles ${cPeak.particles}  arcs ${cPeak.arcs}  motes ${cPeak.motes}  embers ${cPeak.embers}`);
  if (!opts.baseline) {
    const totalS = s.avg * SAMPLE / 1000; // ms → s
    const parts = Object.entries(METHOD_MS).sort((a, b) => b[1] - a[1]);
    let wrappedS = 0;
    console.log('  split  : ' + parts.map(([k, v]) => `${k} ${(v / 1000).toFixed(2)}s`).join('  '));
    for (const [, v] of parts) wrappedS += v / 1000;
    console.log(`           inline remainder ${(totalS - wrappedS).toFixed(2)}s (director, the enemy pass, the wraps, the burn ticks)`);
    for (const k in METHOD_MS) delete METHOD_MS[k];
  }
}

console.log(`PROFILE — depth ${D} (Blackboard), level 67, the player's build (Split×8 Seeker×8 Scorch×3 Friend×5 + Emberwake)`);
run('V0a d11 SWARM phase (the full field, the fan + homing + burn + trail, no Warden)', {});
run('V0b d11 FIGHT phase (the Warden from frame 1, the field cleared on its arrival)', { warden: true });
run('V1  d11 swarm, NO projectiles (fan + homing + the collide loop removed)', { noProj: true });
run('V3  d1 SWARM baseline (the same build at the start of the run)', { baseline: true, depth1: true });
