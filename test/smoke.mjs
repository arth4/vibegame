// smoke.mjs — headless simulation of the core loop. Runs the real Game class
// in Node with scripted input and asserts the simulation stays sane: no
// crashes, no NaNs, bounded entity counts, and that the roguelite loop +
// depth/boss path actually fire.
//
// Scenario A: a passive, unmodified player (dies to the pressure).
// Scenario B: a heavily buffed player that survives past the first depth so we
//            exercise recomputeScale(), the Warden boss, and boss-down.
//
// Run:  "<node>" test/smoke.mjs
import { Game } from '../js/game.js';

let failures = 0;
const assert = (cond, msg) => { if (!cond) { failures++; console.error('  FAIL: ' + msg); } };
const finite = (n) => Number.isFinite(n);

function makeGame() {
  const g = new Game();
  const ev = { levelup: 0, depth: 0, boss: 0, gameover: null };
  g.on('levelup', (opts) => { ev.levelup++; assert(Array.isArray(opts) && opts.length >= 1, 'levelup emits options'); });
  g.on('depth', (d) => { ev.depth++; assert(d >= 2, 'depth event has depth'); });
  g.on('boss', () => { ev.boss++; });
  g.on('gameover', (s) => { ev.gameover = s; });
  g.setCamera(1280, 720);
  return { g, ev };
}

function drive(g, seconds, buff = false) {
  const dt = 1 / 60;
  const frames = seconds * 60;
  let t = 0;
  for (let i = 0; i < frames; i++) {
    const a = t * 0.9;
    const vx = Math.cos(a), vy = Math.sin(a * 1.7);
    g.input.right = vx > 0.15; g.input.left = vx < -0.15;
    g.input.down = vy > 0.15; g.input.up = vy < -0.15;
    g.input.dash = (i % 120) < 3;
    g.update(dt);
    t += dt;
    if (buff) { g.player.hp = g.player.maxHp; } // keep the buffed player alive
    if (g.mode === 'levelup') g.chooseMutation((Math.random() * g.levelUpOptions.length) | 0);
    if (g.mode === 'gameover') break;
  }
  for (let i = 0; i < 120; i++) g.update(dt); // settle fx
  return t;
}

function checkState(g) {
  assert(finite(g.player.x) && finite(g.player.y), 'player pos finite');
  for (const e of g.enemies) if (!finite(e.x) || !finite(e.y)) { assert(false, 'enemy pos finite'); break; }
  assert(g.enemies.length <= 400, `enemies bounded (${g.enemies.length})`);
  assert(g.projectiles.length <= 420, `projectiles bounded (${g.projectiles.length})`);
  assert(g.particles.length <= 600, `particles bounded (${g.particles.length})`);
  assert(g.enemyProjectiles.length <= 280, `enemy projectiles bounded (${g.enemyProjectiles.length})`);
  assert(g.mode !== 'levelup', 'not stuck in levelup');
}

// --- Scenario A: passive player -------------------------------------------
{
  const { g, ev } = makeGame();
  g.start();
  assert(g.mode === 'playing', 'A: start() -> playing');
  const t = drive(g, 20 * 60);
  checkState(g);
  assert(ev.levelup >= 1, `A: level-ups happened (got ${ev.levelup})`);
  assert(g.mode === 'gameover', 'A: passive player eventually dies');
  assert(ev.gameover, 'A: gameover event fired');
  console.log(`A  passive  | t=${t.toFixed(0)}s lvl=${g.player.level} kills=${g.kills} score=${g.score} levelups=${ev.levelup} -> ${g.mode}`);
}

// --- Scenario B: buffed survival across depth + Warden ---------------------
{
  const { g, ev } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6;
  Object.assign(p.stats, { damage: 8000, fireRate: 12, projCount: 10, projSpeed: 900, pierce: 5, speed: 500, dashCdMax: 0.1, aoeRadius: 120, aoeDmg: 500 });
  const t = drive(g, 170, true); // 170s > first depth (120s)
  checkState(g);
  assert(g.depth >= 2, `B: crossed into depth 2+ (depth ${g.depth})`);
  assert(ev.boss >= 1, `B: a Warden spawned (boss events ${ev.boss})`);
  assert(g.mode === 'playing', `B: buffed player still alive (mode ${g.mode})`);
  assert(g.kills > 200, `B: killed plenty (kills ${g.kills})`);
  console.log(`B  buffed   | t=${t.toFixed(0)}s lvl=${p.level} depth=${g.depth} kills=${g.kills} bosses=${ev.boss} -> ${g.mode}`);
}

console.log(failures === 0 ? 'PASS ✅' : `FAIL ❌ (${failures} failure(s))`);
process.exit(failures === 0 ? 0 : 1);
