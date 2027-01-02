// smoke.mjs — headless simulation of the core loop. Runs the real Game class in
// Node with scripted input and asserts the sim stays sane AND that the key FUN
// properties the Fun Evaluator called out actually hold:
//   A: a passive player dies (baseline pressure).
//   B: an invincible player crosses into depth 2 and fights the Warden (no crash).
//   C: a "skilled" player survives to THE DEEP OFFERS (the 4th Warden kill,
//      ~t=380-400s; the 5th Warden is the survival gate, 11-min cap) — and we
//      MEASURE: the field is a horde (not an
//      immovable wall), level-ups keep arriving, each Warden fight is a real
//      but bounded fight, the field clears on Warden death, the beacon
//      (kill-streak) is actually reachable, and the deep's moment fires and
//      resolves inside a real run.
//
// Run:  "<node>" test/smoke.mjs
import { Game } from '../js/game.js';
import { CFG } from '../js/config.js';
import { makeEnemy, makeMote, makeProjectile, makeEProj, updateEProj, spawnEProj, actAvailable, stompAngle, wardenVerbPool, wardenSignature, wardenActs, restInterval } from '../js/entities.js';
import { wardenPhasePlan, spawnBatch, depthScale, wardenHp, wardenPressure, swarmScale, directorUpdate, depthEnv, applyWorldTune } from '../js/director.js';
import { WARDEN_NOUN } from '../js/game.js';
import { MUTATIONS, DEEP_CARDS, rollOptions } from '../js/mutations.js';
import { CARD_FLAVOR, placeName } from '../js/flavor.js';
import { SKINS, NEON_SKIN, BEATS, BG_MOTES } from '../js/render.js';
import { GameAudio, MUSIC_THEMES, buildBar } from '../js/audio.js';
import { cleared, titleForDepth, sanitizeName, insertScore, MAX_SCORES } from '../js/scores.js';
import { createDebugTracker, buildReport } from '../js/debug.js';
import { measureAll, scaleInvarianceGuard } from './size-probe.mjs';
import { readFileSync } from 'fs';

let failures = 0;
const assert = (cond, msg) => { if (!cond) { failures++; console.error('  FAIL: ' + msg); } };
const finite = (n) => Number.isFinite(n);
const median = (a) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
// b59.115 (QA): a deterministic PRNG for the statistical pins — a golden
// count under a fixed seed can never flake, and a weight regression still
// moves it by dozens of counts.
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function makeGame() {
  const g = new Game();
  const ev = { levelup: 0, depth: 0, boss: 0, bossdown: 0, gameover: null };
  g.on('levelup', (opts) => { ev.levelup++; assert(Array.isArray(opts) && opts.length >= 1, 'levelup emits options'); });
  // Portal acts (R39): depth advances through the portal — 'descend' is the
  // event, ev.depth counts descents.
  g.on('descend', (s) => { ev.depth++; assert(s.depth >= 2, 'descend event has depth'); });
  g.on('boss', () => { ev.boss++; });
  g.on('gameover', (s) => { ev.gameover = s; });
  g.setCamera(1280, 720);
  return { g, ev };
}

function scriptedInput(g, i, t) {
  const a = t * 0.9;
  const vx = Math.cos(a), vy = Math.sin(a * 1.7);
  g.input.right = vx > 0.15; g.input.left = vx < -0.15;
  g.input.down = vy > 0.15; g.input.up = vy < -0.15;
  g.input.dash = (i % 150) < 4;
}

// Portal acts (R39; R57 forked): depth advances through the gates, not the
// clock. A bot that wants to descend takes the same beat a real player
// takes: when the gates stand, walk into one (the first — the bot has no
// map to read). Returns true when the portal input was used.
function towardPortal(g, p) {
  if (!g.portals.length) return false;
  const pt = g.portals[0];
  const dx = pt.x - p.x, dy = pt.y - p.y;
  const d = Math.hypot(dx, dy) || 1;
  const nx = dx / d, ny = dy / d;
  g.input.right = nx > 0.15; g.input.left = nx < -0.15;
  g.input.down = ny > 0.15; g.input.up = ny < -0.15;
  g.input.dash = false;
  return true;
}

// Case B only (R40; R41: the portal now opens a fixed walk away from the
// player, not on the corpse — B still must kill the Warden, it just walks to
// the gate afterwards). One stall mechanism was captured by probe (1-in-200):
// a LIT B stalls in the 672-900px band (outside projectile reach —
// 480 px/s x 1.4s life — inside its 900px aim range: shots expire in flight,
// Warden charges aim at B's stale position). (R48: the second mechanism —
// a DIM B with a picked Hollow Light couldn't fire while the blind Warden
// ran its orbit, an unrecoverable deadlock for a bot with no agency — is
// gone with the dim.) It dies the same way a real player's stall does:
// ENGAGE. Walking at it (500 px/s + a 0.1s-cooldown dash train) closes the
// 672-900px band in ~2s — b59.127: the dash is a pure phase again (no base
// contact hit), so the kill is the gun: 8000 damage x 10 shots the moment
// the Warden is inside the 672px shot reach.
function towardWarden(g, p) {
  const w = g.enemies.find((e) => e.boss);
  if (!w) return false;
  const dx = w.x - p.x, dy = w.y - p.y;
  const d = Math.hypot(dx, dy) || 1;
  const nx = dx / d, ny = dy / d;
  g.input.right = nx > 0.15; g.input.left = nx < -0.15;
  g.input.down = ny > 0.15; g.input.up = ny < -0.15;
  g.input.dash = true;
  return true;
}

// C and D measure the core kill->light economy ("killers keep their glow").
// One card's designed cost is the glow economy (Flare Dash: dashes burn 20)
// — a real player takes it knowing the trade, so the auto-pick skips it;
// its cost is the card's design, not an economy regression; B still picks
// fully at random and exercises it.
// (R48: Hollow left the set — it is an OVERDRIVE bonus now, free to take.
// b57: Hollow/Wide Cut is gone entirely — its slot is Finisher.
// b59.100: Gilded Feast is retired from the pool with its card; the old
// Black Feast exclusion below is ancient history (it COST glow).)
// b48: gilded feast refunds (no longer a glow cost). b59.44 (Case C flake):
// Overload joins the set — the beam auto-spends 20 drive on every payable
// 9th shot, so a no-agency bot carrying it spends the meter economy the
// case measures (the same R47 distortion class as Flare Dash). Presence
// stays in the pool: it is meter-neutral-or-better (Conduct feeds).
const GLOW_COST = new Set(['flaredash', 'overload']);
function pickMutation(g) {
  const opts = g.levelUpOptions;
  const ok = [];
  for (let i = 0; i < opts.length; i++) if (!GLOW_COST.has(opts[i].id)) ok.push(i);
  if (ok.length) { g.chooseMutation(ok[(Math.random() * ok.length) | 0]); if (g.mode === 'apex') g.chooseApex((Math.random() * 3) | 0); return; } // b59.31: the 10th pick opens the branch — resolve it
  // Forced to take the glow-cost card (rare: all 3 options are). A real
  // player takes the survivable one. (R48: the old Black Feast exclusion is
  // gone — the re-cut Gilded Feast refunds glow while OVERDRIVE and never
  // costs it; the R39 glow-collapse tail it guarded against is dead with
  // the dim.) R47 QA flake catch (1-in-~40 Case C glow-gate fail): Flare
  // Dash is the card a no-agency bot distorts — the bot dashes on a timer,
  // each dash burns 20 glow (R48: was 30), dragging the measured overdrive
  // share off the plain baseline (probed pre-R48: 19-25% low-glow frames
  // vs 0% plain). A HUMAN wants Flare Dash; the bot just spends the economy
  // the case measures, so the fallback skips it too.
  const safe = [];
  for (let i = 0; i < opts.length; i++) if (!GLOW_COST.has(opts[i].id)) safe.push(i);
  const pool = safe.length ? safe : opts.map((o, i) => i);
  g.chooseMutation(pool[(Math.random() * pool.length) | 0]);
  if (g.mode === 'apex') g.chooseApex((Math.random() * 3) | 0); // b59.31
}

// b59.148 (player): the deep's decline slot is gone — one of the three is
// taken. The survival bot (Case C) takes the safest card it's offered:
// its loadout is tuned for the plain build, and a disruptive pick (the
// re-roll unwrites it, Deep Slam taxes its dashes) would be bot tuning
// flake, not a game bug. The order is safeties/buffs first; the fallback
// (nothing safe offered) takes the first slot — deterministic either way.
const DEEP_SAFE_FIRST = ['wardrum', 'relentless', 'hardlight', 'deaththroes', 'remembered', 'deadfall', 'emberwake', 'novastep', 'afterstep', 'crown', 'simulacrum', 'deepslam', 'reroll'];
function pickDeepSafe(g) {
  const offer = g.deepOffer || [];
  let pick = 0;
  for (const id of DEEP_SAFE_FIRST) {
    const i = offer.findIndex((c) => c.id === id);
    if (i >= 0) { pick = i; break; }
  }
  g.chooseDeep(pick);
}

function checkState(g) {
  assert(finite(g.player.x) && finite(g.player.y), 'player pos finite');
  for (const e of g.enemies) if (!finite(e.x) || !finite(e.y)) { assert(false, 'enemy pos finite'); break; }
  assert(g.enemies.length <= 400, `enemies bounded (${g.enemies.length})`);
  assert(g.projectiles.length <= 420, `projectiles bounded (${g.projectiles.length})`);
  assert(g.particles.length <= 600, `particles bounded (${g.particles.length})`);
  assert(g.enemyProjectiles.length <= 280, `enemy projectiles bounded (${g.enemyProjectiles.length})`);
  assert(g.motes.length <= CFG.fx.maxMotes + 5, `motes bounded (${g.motes.length})`);
  assert(g.mode !== 'levelup', 'not stuck in levelup');
}

// --- A: death path (a sitting duck that doesn't play dies) -------------------
{
  const { g, ev } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 15; p.hp = 15; p.stats.presence = 0; p.stats.overload = 0; p.xpNext = 1e9; // no upgrades, no regen, doesn't move
  const dt = 1 / 60;
  let t = 0;
  for (let i = 0; i < 180 * 60; i++) {
    g.input.up = g.input.down = g.input.left = g.input.right = g.input.dash = false;
    g.update(dt); t += dt;
    if (g.mode === 'gameover') break;
  }
  for (let i = 0; i < 120; i++) g.update(dt);
  checkState(g);
  assert(g.mode === 'gameover', `A: a sitting duck dies (mode ${g.mode})`);
  assert(ev.gameover, 'A: gameover event fired');
  console.log(`A sitting-duck | died @${t.toFixed(0)}s kills=${g.kills}`);
}

// --- B: invincible, crosses depth + Warden ----------------------------------
{
  const { g, ev } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6;
  Object.assign(p.stats, { damage: 8000, fireRate: 12, projCount: 10, pierce: 5, speed: 500, dashCdMax: 0.1, aoeRadius: 120, aoeDmg: 500 });
  const dt = 1 / 60;
  let t = 0;
  const pickAny = (gg) => { gg.chooseMutation((Math.random() * gg.levelUpOptions.length) | 0); if (gg.mode === 'apex') gg.chooseApex((Math.random() * 3) | 0); }; // b59.31: never stall in the apex branch
  for (let i = 0; i < 170 * 60; i++) { if (!towardWarden(g, p) && !towardPortal(g, p)) scriptedInput(g, i, t); g.update(dt); t += dt; p.hp = p.maxHp; if (g.mode === 'levelup') pickAny(g); }
  let guardB = 0; while (g.mode === 'levelup' && guardB++ < 60) pickAny(g);
  for (let i = 0; i < 120; i++) g.update(dt);
  guardB = 0; while (g.mode === 'levelup' && guardB++ < 60) pickAny(g); // settle can trigger fresh level-ups (magnet)
  checkState(g);
  assert(g.depth >= 2, `B: crossed into depth 2+ (depth ${g.depth})`);
  // The world-path line's data: one entry per depth, neon first (R41 FE).
  assert(Array.isArray(g.worldPath) && g.worldPath.length === g.depth && g.worldPath[0] === 'neon',
    `B: worldPath tracks the descent (${(g.worldPath || []).join('>')})`);
  assert(ev.boss >= 1, `B: a Warden spawned (boss events ${ev.boss})`);
  assert(g.mode === 'playing', `B: still alive (mode ${g.mode})`);
  console.log(`B invincible | t=${t.toFixed(0)}s depth=${g.depth} kills=${g.kills} bosses=${ev.boss}`);
}

// --- C: skilled player — measure the fun properties --------------------------
{
  // b59.173 (flake fix, the shelved "fix it when it repros"): Case C is a
  // 660s full playthrough — THE survival gate — and it ran on LIVE
  // Math.random: the sim's own rolls AND the bot's card picks. A rare weak
  // draw (build + a stretched Warden fight + the enrage) kills the no-agency
  // bot before the deep's moment — the b59.116 minor, shelved, reprod in
  // the b59.171 gate run (mode gameover on the C assert). The fix is the
  // file's own precedent (Case I's seeded golden): the WHOLE case — sim
  // rolls + bot picks — runs under one fixed seed, so the gate can never
  // flake and a genuine survival regression still trips it. Golden 0xC0DE:
  // depth 6 in the window, wardenFights [11, 11, 21, 37, 44]s — mid-window.
  // Re-pin the golden only on a deliberate sim change (the I-case wording).
  const realRandom = Math.random;
  Math.random = mulberry32(0xC0DE);
  const { g } = makeGame();
  g.start();
  const p = g.player;
  // A TOUGH-skilled player (R37): the bot stands in for "skilled" — it kites
  // on a fixed pattern and can't read Warden telegraphs, so it carries the
  // one thing a real skilled player has instead of positioning: durability.
  // (b59.116: the deep speaks on the descent INTO DEPTH 5; the d3-d5 Wardens
  // are ×2/×3/×5 the b59.41 HP — the depth-5 Warden at 125k is the survival
  // gate: a weak random build stretches the fight long.) 5/5 trials
  // survive to depth 6 within the cap with this.
  // damageBase: 60 — b59.157 made Focal Beam / Heavy Shot re-derive damage
  // from the base additively; without this the bot's strong 60 would be
  // wiped to CFG.weapon.damage (12) on the first beam/oversize pick.
  Object.assign(p.stats, { damage: 60, damageBase: 60, fireRate: 4, projCount: 2, pierce: 1, speed: 300, dashCdMax: 0.5 });
  // QA BUG 2 (b59.31): the W5 survival gate flaked ~15% at 600 hp (deaths at
  // wardensDown=4, t≈507-575s — pre-existing, not the deep rework). A skilled
  // player has more headroom than a smoke bot: 900 made the gate robust
  // without changing what the case measures (horde shape, level-ups, fights).
  // b59.116 QA (SHIP-WITH-MINORS P1): the enrage added a new flake path —
  // a weak random draw can stretch a fight past the 70s mark, and the
  // enraged Warden (dmg mirror-ramping to ×2.5, the b59.124 tempo surge —
  // ×0.45 rest, ×1.15 chase) can
  // kill the no-agency bot inside the gate. 1200 closes it with the case's
  // own story (the bot carries durability, not positioning).
  p.maxHp = 1200; p.hp = 1200; p.stats.hpMoteLvl = 5; // b59.169: the bot carries Sap at max — the red-mote top tier (30% of kills drop a 5-HP red mote)

  let bossSpawnAt = -1;
  const fights = [];
  let clearLeft = -1;
  g.on('boss', () => { bossSpawnAt = g.time; });
  g.on('bossdown', () => {
    if (bossSpawnAt >= 0) { fights.push(g.time - bossSpawnAt); bossSpawnAt = -1; }
    clearLeft = g.enemies.length; // read right after the clear
  });

  const dt = 1 / 60;
  // 11 min cap: the deep speaks when the d5 Warden FALLS (b59.122) — the
  // kill IS the depth-6 door, so the offer lands exactly at the window edge
  // — and the fatter d3-d5 Wardens stretch the fights. The window absorbs a
  // slow run (probe: the bot reaches the d5 kill at ~660s); the post-window
  // settle loop below answers the offer if it spoke.
  const frames = 660 * 60;
  let t = 0, maxConc = 0, maxBeacon = 0, odFrames = 0;
  const levelTimes = [];
  for (let i = 0; i < frames; i++) {
    if (!towardPortal(g, p)) scriptedInput(g, i, t);
    g.update(dt);
    t += dt;
    if (g.overdrive) odFrames++;
    if (g.mode === 'levelup') { levelTimes.push(t); pickMutation(g); }
    // THE DEEP OFFERS (R37; b59.116: the descent gates): the survival bot
    // TAKES ONE (b59.148: decline is gone) — the safest card it's offered
    // (pickDeepSafe), so its tuned loadout stays tuned; the pick branch
    // itself is Case J's job.
    if (g.mode === 'deepchoice') pickDeepSafe(g);
    maxConc = Math.max(maxConc, g.enemies.length);
    maxBeacon = Math.max(maxBeacon, g.streakMult);
    if (g.mode === 'gameover') break;
  }
  // A real player clicks through any pending level-ups; do the same for a
  // clean end state. b59.122: the deep's moment moved off the door onto the
  // KILL — the d5 Warden dying IS the depth-6 door (probe: ~660s), so the
  // offer now lands exactly at the window edge: queued, mid-breath, or
  // chained behind fresh clear-XP level-ups when the window ends (the
  // 0.7s breath pauses while pendingLevels > 0). Settle until the world is
  // truly still: resolve level-ups, let the breath count, take the offer
  // when it speaks (b59.148: one is taken), repeat.
  let guard = 0;
  while (guard++ < 240 && (g.mode === 'levelup' || g.mode === 'deepchoice' || g.deepQueued)) {
    if (g.mode === 'levelup') pickMutation(g);
    else if (g.mode === 'deepchoice') pickDeepSafe(g); // the bot takes one (see the loop above)
    else g.update(dt); // playing: the breath (deepFadeT) counts down
  }
  for (let i = 0; i < 120; i++) g.update(dt);
  guard = 0; while (g.mode === 'levelup' && guard++ < 60) pickMutation(g); // settle can trigger fresh level-ups (Warden-clear XP)
  checkState(g);

  const gaps = [];
  for (let i = 1; i < levelTimes.length; i++) gaps.push(levelTimes[i] - levelTimes[i - 1]);
  const maxFight = fights.length ? Math.max(...fights) : 0;

  console.log(`C skilled  | t=${t.toFixed(0)}s lvl=${p.level} depth=${g.depth} kills=${g.kills} mode=${g.mode}`);
  console.log(`            maxConcurrent=${maxConc} (cap ${CFG.spawn.maxConcurrent})  medianLevelGap=${median(gaps).toFixed(0)}s  levelups=${levelTimes.length}`);
  console.log(`            wardenFights=[${fights.map(f => f.toFixed(0)).join(', ')}]s  fieldAfterWarden=${clearLeft}  maxBeacon=${maxBeacon.toFixed(2)}`);

  assert(g.mode === 'playing', `C: skilled player survives to the deep's moment (mode ${g.mode})`);
  // QA b44 final: the old `< cap - 5` assert flaked ~2.5% — the sim clamps
  // spawns at the cap (maxConc <= cap holds by construction), and the
  // non-deterministic playthroughs occasionally saturate it (loop 1: run 38
  // hit 120 exactly). "Does a full-cap field feel like a wall?" is a
  // fun/balance question — filed as a standing FE audit item, not a
  // correctness gate. The sanity check that remains: the cap held.
  assert(maxConc <= CFG.spawn.maxConcurrent, `C: spawn cap held (max ${maxConc} <= cap ${CFG.spawn.maxConcurrent})`);
  assert(levelTimes.length >= 8, `C: level-ups keep arriving (got ${levelTimes.length})`);
  assert(median(gaps) < 90, `C: median time-to-level < 90s (got ${median(gaps).toFixed(0)}s)`);
  assert(fights.length >= 1, `C: at least one Warden fight happened (got ${fights.length})`);
  assert(maxFight >= 4 && maxFight < 150, `C: Warden fight is a real, bounded fight (max ${maxFight.toFixed(0)}s)`);
  assert(clearLeft >= 0 && clearLeft < 12, `C: field clears on Warden death (left ${clearLeft})`);
  assert(maxBeacon > 0.5, `C: the beacon is reachable (max ${maxBeacon.toFixed(2)})`);
  // Run-based, not point-in-time: the run ends mid-Warden-fight, and the
  // glow dips during fights (spawns pause, kills stop). The economy
  // property (R48) is the inverse of the old one: a killing player is in
  // OVERDRIVE a good share of the run — kill + mote income outpace the 5/s
  // decay, so the +20% bonus is a lived state, not a ghost.
  assert(odFrames > frames * 0.2, `C: a killing player is often OVERDRIVE (${odFrames}/${frames} frames)`);
  // b59.122 (was b59.116): the gate is SURVIVAL to the deep's moment — the
  // d5 Warden's KILL (the offer, if it spoke, was resolved by the settle
  // loop above) with mode=playing. The kill sits at the window edge; a
  // slow build that ends mid-d5-fight has not heard the deep yet — REACH
  // (depth) is the gate, the exact pace is a device-pressure question,
  // not a correctness one, so an un-spoken offer is no failure.
  assert(g.depth >= 5, `C: the run reached the deep's gate (depth ${g.depth}, wardens down ${g.wardensDown})`);
  assert(g.deepChosen == null || DEEP_CARDS.some((c) => c.id === g.deepChosen),
    `C: the deep offer, if it spoke, was answered (the bot takes one — decline is gone) — ${g.deepChosen}`);
  Math.random = realRandom; // the next case gets the real stream, as before
}

// --- D: glow — light is power (R48: glow 0 is harmless; OVERDRIVE is the bonus)
{
  const dt = 1 / 60;
  // Starved ghost: with no kills the glow drains to zero — and R48's core
  // property: glow 0 is HARMLESS. No heal, no lost-sight drift, and the
  // Warden still hunts the ghost (the blind state is gone).
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.stats.damage = 0; p.xpNext = 1e9;
    for (let i = 0; i < 20 * 60; i++) {
      g.input.up = g.input.down = g.input.left = g.input.right = false;
      g.update(dt);
    }
    assert(g.glow < 10, `D: a starved player's glow drains to zero (${g.glow.toFixed(0)})`);
    assert(g.overdrive === false, 'D: a starved player is not OVERDRIVE');
    // No dim heal: hp can only fall (contact damage), never rise — the
    // meter at zero no longer feeds you (regen is 0 by the base stats).
    const hp0 = p.hp;
    for (let i = 0; i < 60; i++) g.update(dt);
    assert(p.hp <= hp0, `D: glow 0 heals nothing (hp ${hp0} -> ${p.hp}, no rise)`);
    // Enemies keep tracking at glow 0 (the lost-sight drift is gone):
    // drag one far away — it must come back, not drift to a last-sight.
    const e0 = g.enemies.find((e) => !e.boss);
    if (e0) {
      e0.x = p.x + 300; e0.y = p.y;
      const d0 = Math.hypot(e0.x - p.x, e0.y - p.y);
      for (let i = 0; i < 30; i++) g.update(dt);
      const d1 = Math.hypot(e0.x - p.x, e0.y - p.y);
      assert(d1 < d0 - 20, `D: enemies keep tracking at glow 0 (${d0.toFixed(0)} -> ${d1.toFixed(0)}px)`);
    }
    // Run to the first heartbeat: the Warden spawns and must find the ghost.
    for (let i = 0; i < (135 - 20) * 60; i++) g.update(dt);
    const w = g.enemies.find((e) => e.boss);
    assert(!!w, 'D: the Warden arrives even at glow 0');
    if (w) {
      const wd = Math.hypot(w.x - p.x, w.y - p.y);
      assert(w.blind === undefined && wd < 700, `D: the Warden hunts the ghost — no blind state (dist ${wd.toFixed(0)}px)`);
    }
  }
  // And a killing player is often OVERDRIVE: kills + motes outpace the decay.
  {
    // A COMPETENT killer (R37 hardening): kill-splash keeps kill income
    // reliable across random builds. The case measures the economy (kill
    // income vs 5/s decay), not kiting luck — a bare kiter's kill rate has a
    // rare collapse tail that would flake the deploy gate on a healthy build.
    // damage: 6000 (R39): a competent killer drops the Warden in one hit,
    // so the tail becomes the designed release — kill, portal, descent,
    // refill — and the economy is measured across a real act boundary.
    // Measured 3× (b42; QA F-flake follow-up): the run is live-sim
    // stochastic (random spawns + random card picks) and carries a rare
    // tail. The MEDIAN of 3 runs is the economy property — a real
    // regression makes all three dark, a tail event makes one.
    const frames = 120 * 60;
    const odFracs = [];
    for (let run = 0; run < 3; run++) {
      const { g } = makeGame();
      g.start();
      const p = g.player;
      p.maxHp = 1e6; p.hp = 1e6;
      Object.assign(p.stats, { aoeRadius: 50, aoeDmg: 10, damage: 6000 });
      let odFrames = 0, t = 0;
      for (let i = 0; i < frames; i++) {
        if (!towardPortal(g, p)) scriptedInput(g, i, t); g.update(dt); t += dt; p.hp = p.maxHp;
        if (g.overdrive) odFrames++;
        if (g.mode === 'levelup') pickMutation(g);
      }
      odFracs.push(odFrames / frames);
    }
    odFracs.sort((a, b) => a - b);
    const med = odFracs[1];
    assert(med > 0.2, `D: a killing player is often OVERDRIVE (median ${Math.round(med * 100)}% of frames; runs ${odFracs.map((f) => Math.round(f * 100) + '%').join('/')})`);
  }
  console.log(`D glow     | (see asserts) glow 0 is harmless, killers are often OVERDRIVE`);
}

// --- E: Warden shockwave — the A2 signature verb must actually fire (R28) ----
// Without this, a regression that stops the wave from ever firing (or from ever
// dealing damage) would pass A-D silently. Deterministic: force the wind-up.
{
  const { g } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6; p.stats.damage = 0; p.stats.presence = 0; p.stats.overload = 0; p.xpNext = 1e9;
  const w = makeEnemy('warden', p.x + 120, p.y, 1);
  w.arch = 2;                      // A2 owns the shockwave verb
  w.state = 'shockwave';           // force the wind-up (stateT 0.05 -> fires in ~3 frames)
  w.stateT = 0.05;
  g.enemies.push(w);
  const dt = 1 / 60;
  let guard = 0;
  while (!g.shockwave && guard++ < 10) g.update(dt);
  assert(!!g.shockwave, 'E: the shockwave fires (game.shockwave set)');
  // b59.69 (player: "scale it up so it always reached the edge of the area
  // no matter where it starts"): the sweep is sized to the FAR RIM.
  const ar = g.arena;
  assert(ar && Math.abs(g.shockwave.max - (Math.hypot(g.shockwave.x - ar.x, g.shockwave.y - ar.y) + ar.r)) < 1,
    `E: the sweep is sized to the far rim (max ${g.shockwave.max.toFixed(0)} = dist-to-centre + arena.r — it always reaches the edge of the room)`);
  // The player stands 120px out: the ring's hit band (r ± 26) crosses them.
  const expect = CFG.warden.shockwave.dmg * g.depthScale.dmg;
  const hp0 = p.hp;
  // b59.69: the sweep crosses the WHOLE room now (it is 5s+ of live sim), so
  // the test runs live only to the CROSSING — the ring (230 px/s) passes the
  // player 120px out in ~0.5s — and asserts the exact number there. The
  // boss is pinned in place for this window (its chase would close the 120px
  // gap and its contact would tax the exact-hit assert).
  const wx0 = w.x, wy0 = w.y;
  let frames = 0;
  while (g.shockwave && (hp0 - p.hp) < expect - 0.1 && frames++ < 120) { g.update(dt); w.x = wx0; w.y = wy0; }
  // depthScale is depth-only now (b59.41) — the tolerance just guards rounding
  assert(Math.abs((hp0 - p.hp) - expect) < 0.1, `E: one crossing = exactly one hit (${(hp0 - p.hp).toFixed(2)} vs ${expect.toFixed(2)})`);
  // The expiry is pure math (r > max): fast-forward the sweep to its far-rim
  // edge instead of live-running the room-cross (the boss is still alive —
  // b59.162: the ring no longer outlives its caster; the death test is next).
  g.shockwave.r = g.shockwave.max - 1;
  g.update(dt);
  assert(g.shockwave === null, 'E: the ring expires after r > max — the sweep ends at the far rim');
  // b59.162 (device: "Stop shockwave on warden kill"): the ring dies WITH
  // its caster. Cast a second ring, kill the Warden mid-sweep — the field
  // must be gone, not a hazard orphaned from its boss.
  w.state = 'shockwave'; w.stateT = 0.05;
  let guard2 = 0;
  while (!g.shockwave && guard2++ < 10) g.update(dt);
  assert(!!g.shockwave, 'E: the second ring fires (recast for the death test)');
  // b59.168 (device: "Some warden attacks still continue after it has
  // died"): the release quiets the room too — stage the boss's LIVE teeth
  // (its own shots, boss-flagged) and a hot crack from an EARLIER stomp,
  // plus one swarm shot that must survive.
  const orb = makeEProj(w.x, w.y, 0, { speed: 150, dmg: 1, radius: 7, life: 6, color: '#ff8a8a', boss: true, pursuit: true });
  const bolt = makeEProj(w.x, w.y, 1, { speed: 120, dmg: 1, radius: 7, life: 3, color: '#ff8a8a', boss: true });
  const swarmShot = makeEProj(w.x, w.y, 2, { speed: 100, dmg: 1, radius: 7, life: 3, color: '#8dff9a' }); // a spitter's — not the boss's
  g.enemyProjectiles.push(orb, bolt, swarmShot);
  const jag = [{ t: -300, o: 0 }, { t: 0, o: 40 }, { t: 300, o: 0 }];
  g.addCrack(w.x - 260, w.y, 0, jag, false, { life: 8, saws: { dmg: 10 } });
  const crack = g.cracks[g.cracks.length - 1];
  assert(crack.saws !== null && crack.age < crack.life, 'E: b59.168 — the staged crack is a live rail (saw-hosting, still hot) before the kill');
  g.damageEnemy(w, 1e9);
  assert(g.shockwave === null, 'E: b59.162 — the fired ring dies with the boss (device: "Stop shockwave on warden kill")');
  assert(!g.enemyProjectiles.includes(orb) && !g.enemyProjectiles.includes(bolt),
    'E: b59.168 — the boss\'s own teeth die with the boss (its shots leave the room)');
  assert(g.enemyProjectiles.includes(swarmShot), 'E: b59.168 — the swarm\'s shots are not the boss\' (they keep flying)');
  assert(crack.age >= crack.life, `E: b59.168 — the hot crack seals on the boss death (age ${crack.age} ≥ life ${crack.life} — no saws, no burn)`);
  // b59.27 (player, device): the 1→2 cliff — the batch steps 1→2→3→4
  // (was 1→3→4), so the descent can at most DOUBLE the batch, never
  // triple it. b59.30 (player, device): the per-level rate step is
  // QUARTERED — +0.0875 (was +0.35, from +0.45) — the descent no longer
  // reads as "more things"; the rhythm envelope now owns within-level pressure (b59.41: the time ramp is gone).
  assert(Math.abs(depthScale(2).rate - 1.5) < 1e-9, `E: b59.54 — the level's rate baseline steps +0.5 per depth (b59.77; depth 2 door → ${depthScale(2).rate})`);
  assert(spawnBatch(1.9) === 1 && spawnBatch(2.1) === 2 && spawnBatch(3.1) === 3 && spawnBatch(4.6) === 4 && spawnBatch(10) === 4,
    'E: the batch steps 1→2→3→4 at rate 2 / 3 / 4.5 — no 3× jump at any step');
  // R59.19: the PHASE SPINE — a 4-phase Warden (d10+) shifts at 3/4, 2/4,
  // 1/4: each crossing steps tempo + stats off the BASE and gives a breath.
  {
    const w2 = makeEnemy('warden', p.x + 120, p.y, 1);
    w2.maxHp = 1000; w2.hp = 1000;
    w2.phase = 0; w2.phaseThs = [0.75, 0.5, 0.25];
    w2.baseDmg = w2.dmg; w2.baseSpeed = w2.speed; w2.restT = 0;
    g.enemies.push(w2);
    g.damageEnemy(w2, 251); // 1000 → 749, crosses 0.75
    assert(w2.phase === 1, `E: crossing 75% drops the Warden into phase 1 (${w2.phase})`);
    const tiers = CFG.warden.phases.tiers;
    assert(Math.abs(w2.dmg - w2.baseDmg * tiers[1].dmg) < 1e-9, 'E: phase 1 steps dmg off the BASE');
    assert(w2.restT > 0, 'E: the shift gives it a breath (restT armed)');
    g.damageEnemy(w2, 250); // 749 → 499, crosses 0.5
    assert(w2.phase === 2, `E: crossing 50% → phase 2 (${w2.phase})`);
    g.damageEnemy(w2, 250); // 499 → 249, crosses 0.25
    assert(w2.phase === 3, `E: crossing 25% → phase 3, the desperate one (${w2.phase})`);
    assert(Math.abs(w2.speed - w2.baseSpeed * tiers[3].speed) < 1e-9, 'E: phase 3 steps speed off the BASE');
    // a 1-phase Warden (d1-3, the learnable first gate) never shifts
    const w3 = makeEnemy('warden', p.x + 120, p.y, 1);
    w3.maxHp = 1000; w3.hp = 1000;
    w3.phase = 0; w3.phaseThs = [];
    w3.baseDmg = w3.dmg; w3.baseSpeed = w3.speed; w3.restT = 0;
    g.enemies.push(w3);
    g.damageEnemy(w3, 900); // → 100, 10%
    assert(w3.phase === 0, `E: a 1-phase Warden never shifts (${w3.phase})`);
    // R59.19 (QA backfill): the REAL phase plan from director.js — not a
    // re-implemented copy. The depth → phase-count boundary table:
    for (const [d, pc] of [[1, 1], [2, 2], [3, 2], [6, 2], [7, 3], [9, 3], [10, 4]]) { // b59.42: the 2nd Warden (d2) already earns phase 1 — d1 alone stays the pure gate
      const plan = wardenPhasePlan(d);
      assert(plan.count === pc, `E: depth ${d} → ${pc} HP phase(s) (got ${plan.count})`);
    }
    // …and the threshold formula at pc=2/3 (pc=4's [0.75, 0.5, 0.25] is the
    // hand-set ths exercised above; pc=1's [] is w3).
    const p2 = wardenPhasePlan(4).ths;
    assert(p2.length === 1 && Math.abs(p2[0] - 0.5) < 1e-9, `E: the 2-phase Warden shifts at 50% (${p2})`);
    const p3 = wardenPhasePlan(7).ths;
    assert(p3.length === 2 && Math.abs(p3[0] - 2 / 3) < 1e-9 && Math.abs(p3[1] - 1 / 3) < 1e-9, `E: the 3-phase Warden shifts at 2/3 and 1/3 (${p3})`);
    // One hit crossing TWO thresholds: a single shift to the right tier,
    // stats off the BASE (no compounding on a shifted stat).
    const w4 = makeEnemy('warden', p.x + 120, p.y, 1);
    w4.maxHp = 1000; w4.hp = 1000;
    w4.phase = 0; w4.phaseThs = [0.75, 0.5, 0.25];
    w4.baseDmg = w4.dmg; w4.baseSpeed = w4.speed; w4.restT = 0;
    g.enemies.push(w4);
    g.damageEnemy(w4, 501); // 1000 → 499: crosses 0.75 AND 0.5 in one hit
    assert(w4.phase === 2, `E: a double-cross hit lands in phase 2, not 3 (${w4.phase})`);
    assert(Math.abs(w4.dmg - w4.baseDmg * tiers[2].dmg) < 1e-9, 'E: the double-cross steps off the BASE, no compounding');
    // The breath actually ENDS — a resting Warden that never unstuck would
    // read as a frozen boss. w2's last shift armed the phase-3 rest (0.6s).
    for (let i = 0; i < 90; i++) g.update(1 / 60); // 1.5s > 0.6s
    assert(w2.restT <= 0, 'E: the shift breath expires (restT back to 0)');
  }
  checkState(g);
  console.log(`E shockwave| fired, hit once for ${expect.toFixed(1)}, expired at the far rim, dies with the boss`);
}

// --- E2: b59.162 — the crit-stun apex reaches the Warden, with the boss's
//       5s anti-stun passive (player: "it should stun the warden... it can't
//       be stunned more than once every 5 seconds"). Drives the REAL path:
//       autofire with a 100% crit roll (the crit is rolled at spawn), the
//       Executioner/Stun apex chosen, one staged Warden. -------------------
{
  const { g } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
  p.stats.damage = 0;   // the stun is the test — the damage must not kill
  p.stats.crit = 1;     // every shot is a crit (the roll is at spawn)
  g.apexChosen.executioner = 'stun';
  const w = makeEnemy('warden', p.x + 120, p.y, 1);
  w.maxHp = 1e9; w.hp = 1e9;
  g.enemies.push(w);
  const dt = 1 / 60;
  let guard = 0;
  while ((w.stunT || 0) <= 0 && guard++ < 300) g.update(dt); // the autofire crit lands
  assert((w.stunT || 0) > 0, `E2: b59.162 — a crit STUNS the Warden (${(w.stunT || 0).toFixed(2)}s left)`);
  assert(w.stunCdT > CFG.warden.stunImmunity - 0.1, `E2: the boss's 5s anti-stun window is owed from the hit (${w.stunCdT.toFixed(2)}s)`);
  // the first stun releases; the window OUTLIVES the stun and eats every
  // further crit (the autofire keeps landing — each one bounces)
  let guard2 = 0;
  while ((w.stunT || 0) > 0 && guard2++ < 100) g.update(dt);
  assert((w.stunT || 0) <= 0, 'E2: the first stun releases');
  let guard3 = 0;
  while (guard3++ < 60) g.update(dt); // 1.0s of bouncing crits
  assert((w.stunT || 0) <= 0 && w.stunCdT > 0, `E2: crits in the window don't re-stun (window ${w.stunCdT.toFixed(2)}s left)`);
  // the window runs out in real sim (5s from the hit — the stun + release +
  // the 1.0s above are already inside it); the next crit lands again and
  // re-arms the window
  let guard4 = 0;
  while ((w.stunT || 0) <= 0 && guard4++ < 1500) g.update(dt);
  assert((w.stunT || 0) > 0, `E2: b59.162 — after the 5s the Warden stuns again (${(w.stunT || 0).toFixed(2)}s left)`);
  assert(w.stunCdT > CFG.warden.stunImmunity - 1, `E2: the re-stun re-arms the window (${w.stunCdT.toFixed(2)}s)`);
  checkState(g);
  console.log('E2 crit stun  | the Executioner/Stun apex reaches the Warden — once per 5s, the window is owed from the hit, the re-stun re-arms — all asserted');
}

// --- F: the novel cards (R29 + R36) — forced-state checks for the new mechanics ---
// The random pick in B exercises these for crash-safety; F asserts each one's
// CORE effect deterministically, so a silent regression (dropped boss flag,
// missing clamp, fever granted by the wrong flare) can't pass the gate green.
{
  const { g } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6; p.stats.presence = 0; p.stats.overload = 0; p.xpNext = 1e9; // no level-ups, no heal
  const dt = 1 / 60;

  // Finisher (b57 rework of Wide Cut — the state-focused card is gone):
  // creatures below half vitality take +75%/level. Measured flat at glow 10
  // (OVERDRIVE off) so the +20% isn't in the number.
  p.stats.finisher = 1;
  g.glow = 10; g.updateGlow(dt);
  const fA = makeEnemy('mote', p.x + 400, p.y, 1);
  fA.hp = 100; fA.maxHp = 100;
  const fB = makeEnemy('mote', p.x + 400, p.y, 1);
  fB.hp = 40; fB.maxHp = 100; // below the 50 line
  g.enemies.push(fA, fB);
  g.damageEnemy(fA, 10);
  g.damageEnemy(fB, 10);
  assert(Math.abs(fA.hp - 90) < 1e-9, 'F: finisher — a full creature takes the plain hit');
  assert(Math.abs(fB.hp - 25) < 1e-9, `F: finisher — a wounded creature takes +50% (${fB.hp})`);
  p.stats.finisher = 0;
  // b59.156 Finisher/Collateral: overkill bounces to the nearest creature
  // within 200px of the kill (a bounce's own overkill is smaller, so a
  // chain converges). Measured at glow 10 (OVERDRIVE off).
  g.apexChosen.finisher = 'collateral';
  const cKill = makeEnemy('mote', p.x + 400, p.y, 1); cKill.hp = 10; cKill.maxHp = 10;
  const cNear = makeEnemy('mote', p.x + 500, p.y, 1); cNear.hp = 1000; cNear.maxHp = 1000; // 100px from the kill
  const cFar = makeEnemy('mote', p.x + 800, p.y, 1); cFar.hp = 1000; cFar.maxHp = 1000; // 400px out
  g.enemies.length = 0; g.enemies.push(cKill, cNear, cFar);
  g.damageEnemy(cKill, 25); // 15 overkill
  assert(cKill.dead, 'F: collateral — the finishing blow kills');
  assert(Math.abs(cNear.hp - 985) < 1e-9, `F: collateral — the 15 overkill bounces to the nearest creature (${cNear.hp})`);
  assert(cFar.hp === 1000, 'F: collateral — a creature past 200px is untouched');
  delete g.apexChosen.finisher;
  // b59.156 Finisher/Dash on the Kill: finishing a creature below half HP
  // readies your dash; a full-HP finish does not.
  g.apexChosen.finisher = 'dashkill';
  p.dashCd = 1.5;
  const dk1 = makeEnemy('mote', p.x + 400, p.y, 1); dk1.hp = 40; dk1.maxHp = 100;
  g.enemies.length = 0; g.enemies.push(dk1);
  g.damageEnemy(dk1, 100);
  assert(dk1.dead && p.dashCd === 0, 'F: dash on the kill — a below-half finish readies the dash');
  p.dashCd = 1.5;
  const dk2 = makeEnemy('mote', p.x + 400, p.y, 1); dk2.hp = 80; dk2.maxHp = 100;
  g.enemies.length = 0; g.enemies.push(dk2);
  g.damageEnemy(dk2, 100);
  assert(dk2.dead && p.dashCd === 1.5, 'F: dash on the kill — a full-HP finish does not');
  delete g.apexChosen.finisher;
  p.dashCd = 0; // leave the dash ready for the flare-dash pins below
  g.enemies.length = 0;
  // b59.157 (player ruling): the "+X%" damage bonuses ADD to one pool —
  // +20% then +12% then +50% is ×1.82, not ×1.2 × ×1.12 × ×1.5 = ×2.016.
  g.glow = 100; g.updateGlow(dt); // settle OVERDRIVE on
  const ad = makeEnemy('mote', p.x + 50, p.y, 1); ad.hp = 40; ad.maxHp = 100; // wounded, in Presence range
  p.stats.presence = 1; p.stats.finisher = 1;
  g.enemies.length = 0; g.enemies.push(ad);
  g.damageEnemy(ad, 10);
  assert(Math.abs(ad.hp - (40 - 18.2)) < 1e-9,
    `F: additive pool — OVERDRIVE +20%, Presence +12%, Finisher +50% is ×1.82, not ×2.016 (${ad.hp})`);
  // "×N" effects stay multiplicative — and apply AFTER the pool:
  // OVERDRIVE +20% then Death Throes 2× is ×2.4.
  const hpS = { max: p.maxHp, hp: p.hp };
  p.stats.deathThroes = 1; p.maxHp = 100; p.hp = 9; // bodyLow(0.1)
  const at = makeEnemy('mote', p.x + 400, p.y, 1); at.hp = 100; at.maxHp = 100; // full: no finisher; 400px: out of Presence
  g.enemies.length = 0; g.enemies.push(at);
  g.damageEnemy(at, 10);
  assert(Math.abs(at.hp - (100 - 24)) < 1e-9, `F: ×N after the pool — +20% then 2× is ×2.4 (${at.hp})`);
  p.stats.deathThroes = 0; p.maxHp = hpS.max; p.hp = hpS.hp;
  p.stats.presence = 0; p.stats.finisher = 0;
  g.glow = 10;
  g.enemies.length = 0;
  // The state changes neither contact nor the gun (the dim gates are gone):
  // a mob hit lands, a Warden hit lands, the gun fires at low glow.
  const hv0 = p.hp;
  g.damagePlayer(20, null);
  assert(p.hp === hv0 - 20, 'F: states — a mob hit LANDS (no safe room in any state)');
  p.hurtChain = 0;                     // reset the R32 chained-hurt escalation so the
  const hv1 = p.hp;                    // second hit measures at flat 20, not pain-scaled
  g.damagePlayer(20, null, true);      // Warden-originated
  assert(p.hp === hv1 - 20, 'F: states — the Warden still lands');
  // 400px out: inside the aim range (900), and the shot is still in flight
  // when the window ends (the target chases at 94 px/s). Invincible: a kill
  // here would cost a 0.03s hitstop that steals the next section's first
  // frame (the R41 flare-dash probe caught exactly this).
  const fh = makeEnemy('mote', p.x + 400, p.y, 1);
  fh.hp = 1e4; fh.maxHp = 1e4;
  g.enemies.push(fh);
  for (let i = 0; i < 90; i++) g.update(dt);
  assert(g.projectiles.length > 0, 'F: states — the gun fires at low glow (no gate)');
  // The dash is its own tool with a FIXED reach (b57: Wide Cut's
  // while-OVERDRIVE widening is gone with the card).
  const mr = CFG.creatures.mote.radius;
  const dr1 = makeEnemy('mote', p.x + p.radius + mr + 21, p.y, 1);
  dr1.hp = 1e4; dr1.maxHp = 1e4;
  const dr2 = makeEnemy('mote', p.x + p.radius + mr + 12, p.y, 1);
  dr2.hp = 1e4; dr2.maxHp = 1e4;
  g.enemies.push(dr1, dr2);
  p.dashActive = true; p.dashT = 0; p.dashHit = new Set(); p.dashBig = false;
  g.dashHit();
  assert(!p.dashHit.has(dr1), 'F: dash — 21px out is beyond the fixed reach');
  assert(p.dashHit.has(dr2), 'F: dash — a close target is reached');
  p.dashActive = false; p.dashT = 0; p.dashHit = null;

  // Flare Dash: 40+ glow dash burns 20 and sets dashBig (FE b48: 30 -> 20
  // so a stashed player spends from the bank and stays OVERDRIVE).
  p.stats.dashFlare = 1;
  g.glow = 60;
  g.input.dash = true;
  g.update(dt);                         // dash triggers (dashCd 0, not active)
  assert(p.dashBig === true, 'F: flare dash — the big dash triggers at 40+ glow');
  assert(Math.abs(g.glow - 40) < 1, `F: flare dash — burns 20 glow (60 -> ${g.glow.toFixed(0)})`);
  for (let i = 0; i < 20; i++) g.update(dt); // let the dash end
  assert(p.dashBig === false, 'F: flare dash — dashBig clears when the dash ends');

  // b59.156 Flare Dash/Gather: the flare DRAGS the struck creature toward
  // you — a pull, not a shove (the knockback vector aims at the player).
  g.apexChosen.flaredash = 'gather';
  const ga = makeEnemy('mote', p.x + 60, p.y, 1); ga.hp = 1e4; ga.maxHp = 1e4;
  g.enemies.length = 0; g.enemies.push(ga);
  p.dashActive = true; p.dashT = 0; p.dashHit = new Set(); p.dashBig = true;
  p.dashX0 = p.x; p.dashY0 = p.y;
  g.dashHit();
  assert(p.dashHit.has(ga), 'F: gather — the flare reaches the creature');
  assert(ga.kbx < -200 && Math.abs(ga.kby) < 1e-9, `F: gather — the pull aims at the player (kbx=${ga.kbx.toFixed(0)}, kby=${ga.kby.toFixed(0)})`);
  // b59.156 Flare Dash/The Path: the flare owns the WHOLE LANE from the
  // dash's origin — a creature on the path past the endpoint circle is
  // struck; 150px off the path is safe.
  g.apexChosen.flaredash = 'thepath';
  const tp1 = makeEnemy('mote', p.x - 120, p.y, 1); tp1.hp = 1e4; tp1.maxHp = 1e4;
  const tp2 = makeEnemy('mote', p.x - 120, p.y + 150, 1); tp2.hp = 1e4; tp2.maxHp = 1e4;
  g.enemies.length = 0; g.enemies.push(tp1, tp2);
  p.dashHit = new Set();
  p.dashX0 = p.x - 400; p.dashY0 = p.y; // the dash started 400px behind the player
  g.dashHit();
  assert(p.dashHit.has(tp1), 'F: the path — a creature on the lane past the endpoint circle is struck');
  assert(!p.dashHit.has(tp2), 'F: the path — 150px off the lane is safe');
  p.dashActive = false; p.dashT = 0; p.dashHit = null;
  delete g.apexChosen.flaredash;

  // Hermetic window (QA b42 — Case F flaked ~5%): the deterministic checks
  // below can't survive a stray kill. A director-spawned stray slain by
  // auto-fire feeds the meter (+8 glow — a beam's payable/broke verdict
  // could flip mid-check) and resets the streak; and a stray on the
  // re-light frame is slain by the re-light flare, which consumes the
  // first-light arm the same frame it's asserted. Stand the director down
  // (the case runs ~4s of sim — a Warden at the 90s mark can't arrive
  // anyway) and pin every existing stray to invulnerable hp; the enemies
  // this case pushes after this line are deliberately killable.
  g.director.timer = 1e9; g.director.sieged = true;
  for (const e of g.enemies) { e.hp = 1e4; e.maxHp = 1e4; }

  // b59.44 Overload (replaces Deep Charge): the meter-gated big swing —
  // the 9th shot becomes a beam when you can pay for it: 3× shot damage
  // through the whole arena, 20 drive (−1/level). Hermetic: a fresh game,
  // no auto-fire, a row of pinned motes, fireSalvo by hand.
  {
    const { g: go } = makeGame();
    go.start();
    const po = go.player;
    po.maxHp = 1e6; po.hp = 1e6; po.xpNext = 1e9;
    go.glow = 30; // payable (≥ 20) but under OVERDRIVE (60): the read is the beam alone
    po.stats.fireRate = 0; // hermetic: no auto-fire
    go.director.timer = 1e9;
    po.stats.overload = 1;
    go.update(dt); // settle: the overdrive flag still reads the constructor's start-100 glow
    const row = [];
    for (let i = 1; i <= 6; i++) {
      const t = makeEnemy('mote', po.x + i * 60, po.y, 1);
      t.speed = 0; t.hp = 1e4; t.maxHp = 1e4;
      go.enemies.push(t); row.push(t);
    }
    const beamFire = () => {
      for (const t of row) t.hp = 1e4;
      go.projectiles.length = 0;
      go.shotN = 8; // the next shot is the 9th
      go.fireSalvo(row[0]); // aims at the leftmost: the line runs through the row
      return go.projectiles.length;
    };
    const want = po.stats.damage * 3;
    assert(beamFire() === 0, 'F: overload — the 9th shot is a beam, not a projectile');
    const d0 = 1e4 - row[0].hp, d5 = 1e4 - row[5].hp;
    assert(Math.abs(d0 - want) < 1 && Math.abs(d5 - want) < 1,
      `F: overload — the beam runs the line: both ends take 3× shot (${d0.toFixed(1)}, ${d5.toFixed(1)} vs ${want.toFixed(1)})`);
    assert(Math.abs(go.glow - 10) < 1, `F: overload — the beam costs 20 drive (30 -> ${go.glow.toFixed(0)})`);
    // broke: the 9th shot goes out plain
    go.glow = 10;
    assert(beamFire() === 1, 'F: overload — broke, the 9th shot is a normal shot');
    // cost scaling: level 7 pays 14 (20 − (7−1)) — b59.96: the ceiling is
    // 8, so the deepest normal level is 7 (the 8th pick is the branch).
    po.stats.overload = 7;
    go.glow = 14;
    assert(beamFire() === 0, 'F: overload — level 7 pays 14 drive (cost −1/level)');
    // Freeburn: while OVERDRIVE the beam costs nothing
    go.apexChosen.overload = 'freeburn';
    go.glow = 70;
    go.update(dt); // settle the overdrive verdict at 60+
    assert(beamFire() === 0 && go.glow > 60, `F: overload/freeburn — OVERDRIVE beams cost no drive (${go.glow.toFixed(0)})`);
    // Latch: the beam pins the creatures it crosses
    go.apexChosen.overload = 'latch';
    beamFire();
    assert(row[2].stunT > 0.35, `F: overload/latch — the beam stuns the creatures it crosses (${row[2].stunT.toFixed(2)}s)`);
    // Afterlight: the beam's light lingers — the line burns 3.5s, 6 dps to
    // anything crossing it (the tick loop has no boss filter: the Warden
    // burns by construction). The beam's own 3× already landed in
    // beamFire(), so this measures only the cut.
    go.apexChosen.overload = 'afterlight';
    const on = makeEnemy('mote', po.x + 180, po.y, 1);
    const off = makeEnemy('mote', po.x + 180, po.y + 60, 1);
    for (const t of [on, off]) { t.speed = 0; t.hp = 1e4; t.maxHp = 1e4; }
    go.enemies.push(on); go.enemies.push(off);
    beamFire(); // the beam (3× instant) arms the cut along the row's line
    const on0 = on.hp, off0 = off.hp;
    for (let i = 0; i < 210; i++) go.update(dt); // 3.5s
    const onBurn = on0 - on.hp, offBurn = off0 - off.hp;
    assert(onBurn > 19 && onBurn < 23, `F: overload/afterlight — the cut burns what's on the line (${onBurn.toFixed(1)} over 3.5s vs ~21)`);
    assert(offBurn < 1, `F: overload/afterlight — off the line nothing burns (${offBurn.toFixed(1)})`);
    // b59.50 (player): the counter runs per SHOT, not per projectile — a
    // split/homing volley is ONE shot however many bolts it throws, so the
    // beam's cadence is set by fire rate alone, never by bolt count.
    go.apexChosen.overload = null;
    po.stats.overload = 1;
    po.stats.projCount = 3;
    go.glow = 30;
    for (const t of row) t.hp = 1e4;
    go.projectiles.length = 0;
    go.shotN = 8; // the next shot is the 9th
    go.fireSalvo(row[0]);
    assert(go.projectiles.length === 2, 'F: overload — the 9th SHOT is a beam however many bolts the volley throws (3 → beam + 2)');
    go.shotN = 0;
    go.projectiles.length = 0;
    go.fireSalvo(row[0]);
    assert(go.shotN === 1 && go.projectiles.length === 3, 'F: overload — a 3-bolt volley is ONE shot (the cadence follows fire rate, not bolt count)');
    po.stats.projCount = 1;
  }

  // b59.44 Presence (replaces Burrow): the proximity field — creatures
  // within range take +12%/level from you. A field, not a shot: it applies
  // centrally in damageEnemy, so Warden included from level 1. Hermetic
  // shot probe (the Deep Charge case's shape): a projectile spawned ON the
  // target lands in one frame, so the damage read is exact.
  {
    const { g: gp } = makeGame();
    gp.start();
    const pp = gp.player;
    pp.maxHp = 1e6; pp.hp = 1e6; pp.xpNext = 1e9;
    gp.glow = 10; // under OVERDRIVE: the field is the only multiplier live
    pp.stats.fireRate = 0; pp.stats.damage = 0;
    gp.director.timer = 1e9;
    pp.stats.presence = 3; // level 3 → +36% in range
    const probe = (dx) => {
      const t = makeEnemy('mote', pp.x + dx, pp.y, 1);
      t.speed = 0; t.hp = 1e4; t.maxHp = 1e4;
      gp.enemies.length = 0; gp.enemies.push(t);
      const s = makeProjectile(t.x, t.y, 0, pp.stats, false);
      s.dmg = 20;
      gp.projectiles.push(s);
      gp.update(dt);
      return 1e4 - t.hp;
    };
    const near = probe(50);
    assert(Math.abs(near - 27.2) < 0.5, `F: presence — in range (50px), a level-3 field hits ×1.36 (${near.toFixed(1)} vs 27.2)`);
    const far = probe(300);
    assert(Math.abs(far - 20) < 0.5, `F: presence — out of range (300px) the field adds nothing (${far.toFixed(1)} vs 20)`);
    // Halo apex: the field grows to 220px
    gp.apexChosen.presence = 'halo';
    const h200 = probe(200);
    assert(Math.abs(h200 - 27.2) < 0.5, `F: presence/halo — the field reaches 220px (200px in range, ${h200.toFixed(1)} vs 27.2)`);
    // Conduct apex: a shot that lands on an in-range creature feeds the meter
    gp.apexChosen.presence = 'conduct';
    const g0 = gp.glow;
    probe(50);
    assert(gp.glow > g0 + 0.5 && gp.glow < g0 + 1.2,
      `F: presence/conduct — a landed in-range shot feeds +1 drive (${g0.toFixed(2)} -> ${gp.glow.toFixed(2)})`);
  }

  // Ward (b57 rework of Repulsor — the state-adjacent aura is gone): a
  // shield absorbs the next hit whole, then recharges. b59.124 (player,
  // device: "the staring shield cooldow is too good — start at 1min and
  // improve from there"): 60s at L1, −5s per level, max 8 (60 → 25 at the
  // cap) — the shield starts as a rare big save.
  p.stats.ward = 1;
  p.wardUp = true; p.wardT = 0;
  const wv0 = p.hp;
  g.damagePlayer(20, null);
  assert(p.hp === wv0, 'F: ward — the shield absorbs the next hit');
  assert(p.wardUp === false, 'F: ward — the shield is spent');
  assert(p.wardT > 59.9 && p.wardT <= 60, `F: ward — the 60s recharge starts (${p.wardT})`);
  p.invuln = 0; p.hurtChain = 0;
  const wv1 = p.hp;
  g.damagePlayer(20, null);
  assert(p.hp === wv1 - 20, 'F: ward — a spent shield no longer absorbs');
  p.wardT = 0.1;
  g.updateWard(0.2);
  assert(p.wardUp === true, 'F: ward — the shield recharges');
  p.wardUp = true; p.invuln = 0; p.hurtChain = 0;
  p.stats.ward = 2;
  g.damagePlayer(20, null);
  // b59.124: 60s − 5s per level, max 8 (the card cap).
  assert(p.wardT > 54.9 && p.wardT <= 55, `F: ward — level 2 recharges at 60 − 5 (${p.wardT})`);
  p.stats.ward = 0; p.wardUp = false; p.wardT = 0;

  // Scorch (b57 rework of Breakthrough — the state-crossing card is gone):
  // your shots brand a 2s burn; the burn ticks in sim time and kills credit
  // normally (score, motes, all of it).
  p.stats.scorch = 1;
  p.stats.fireRate = 0; // hermetic: no auto-fire inside the burn window
  for (let i = 0; i < 12 && g.hitstop > 0; i++) g.update(dt); // drain the kill freeze
  g.enemies.length = 0; // b59.44: clear the invulnerable background strays — the single shot must land on `sc`, not a wanderer that happens to be mid-field
  const sc = makeEnemy('mote', p.x + 5, p.y, 1);
  sc.hp = 1e4; sc.maxHp = 1e4;
  g.enemies.push(sc);
  // spawn the shot ON the target: projectileCollide is distance-only, so the
  // hit is deterministic on the first frame (no speed math to get wrong).
  const sh = makeProjectile(sc.x, sc.y, 0, p.stats, false);
  g.projectiles.push(sh);
  g.update(dt);
  assert(sc.burnT > 1.9, `F: scorch — a landed shot applies the 2s burn (${sc.burnT.toFixed(2)})`);
  sc.hp = 3; // ~0.75s of burn left to live
  const kills0 = g.kills;
  for (let i = 0; i < 90 && !sc.dead; i++) g.update(dt);
  assert(sc.dead, 'F: scorch — the burn can kill');
  assert(g.kills === kills0 + 1, 'F: scorch — a burn kill credits');
  p.stats.fireRate = CFG.weapon.fireRate;
  p.stats.scorch = 0;

  // b59.156 Scorch/Slow Burn: the burn itself is the slow — a lit creature
  // crawls at 70% while it burns, and an unlit twin is untouched.
  // Stand the dash down first: the flare section left input.dash latched
  // (a held dash fires on ready), and a mid-window dash would move the
  // player out from under the displacement read.
  g.input.dash = false; p.dashActive = false; p.dashT = 0;
  p.stats.dashFlare = 0; p.dashCd = 0;
  p.stats.scorch = 1;
  p.stats.fireRate = 0; // hermetic: no auto-fire inside the window
  for (let i = 0; i < 12 && g.hitstop > 0; i++) g.update(dt); // drain the scorch pin's kill freeze
  g.apexChosen.scorch = 'slowburn';
  const sbA = makeEnemy('mote', p.x - 400, p.y, 1); sbA.hp = 1e4; sbA.maxHp = 1e4; sbA.burnT = 2;
  const sbB = makeEnemy('mote', p.x + 400, p.y, 1); sbB.hp = 1e4; sbB.maxHp = 1e4;
  g.enemies.length = 0; g.enemies.push(sbA, sbB);
  g.update(dt); // the burn tick (late in the frame) arms the slow
  assert((sbA.slowT || 0) > 0 && Math.abs(sbA.slowF - 0.3) < 1e-9, `F: slow burn — a lit creature wears the 30% slow (slowT=${(sbA.slowT || 0).toFixed(2)})`);
  assert((sbB.slowT || 0) <= 0, 'F: slow burn — an unlit creature is untouched');
  const a0 = Math.abs(sbA.x - (p.x - 400));
  const b0 = Math.abs(sbB.x - (p.x + 400));
  for (let i = 0; i < 60; i++) g.update(dt);
  const a1 = Math.abs(sbA.x - (p.x - 400)) - a0;
  const b1 = Math.abs(sbB.x - (p.x + 400)) - b0;
  assert(a1 > b1 * 0.65 && a1 < b1 * 0.75, `F: slow burn — the lit twin crawls at ~70% (${a1.toFixed(1)} vs ${b1.toFixed(1)})`);
  delete g.apexChosen.scorch;
  // b59.156 Scorch/Firewall: a lit enemy is claimed ground — no contact
  // damage while the burn runs; once the fire is out, the same body bites.
  g.apexChosen.scorch = 'firewall';
  const fw = makeEnemy('mote', p.x, p.y, 1); fw.hp = 1e4; fw.maxHp = 1e4; fw.burnT = 2;
  g.enemies.length = 0; g.enemies.push(fw);
  const fw0 = p.hp;
  p.invuln = 0;
  g.update(dt); // lit: the contact is swallowed
  assert(p.hp === fw0, 'F: firewall — a lit enemy on your body deals no contact damage');
  fw.burnT = 0;
  p.invuln = 0; p.hurtChain = 0; // fresh body: the pain chain doesn't scale the read
  g.update(dt); // unlit: the same body bites
  assert(p.hp === fw0 - fw.dmg, `F: firewall — once the fire is out the contact bites again (${fw.dmg})`);
  p.invuln = 0; p.hurtChain = 0;
  delete g.apexChosen.scorch;
  g.enemies.length = 0;
  p.stats.scorch = 0;
  p.stats.fireRate = CFG.weapon.fireRate;

  // (b59.100: Gilded Feast is RETIRED with its card — the old
  // while-OVERDRIVE kill-refund pins retire with it. Drive Capacitor is
  // now the meter's kill lane, covered in its own pins.)

  // Fever (the tempo lane that rides OVERDRIVE): a while-OVERDRIVE bonus, +15% pulse rate per level. Measured the
  // honest way: count 'shoot' calls over the same 10s window, plain vs
  // OVERDRIVE (overdrivePulse 2 → 1.3x).
  p.stats.overdrivePulse = 2;
  // Hermetic: the flare-dash section left input.dash latched and the card
  // picked — a dashing player would burn the window's glow (20 per big
  // dash) and the window would measure a different game. Stand the player
  // still and take the card back.
  g.input.up = g.input.down = g.input.left = g.input.right = g.input.dash = false;
  p.stats.dashFlare = 0;
  p.dashCd = 0; p.dashActive = false; p.dashT = 0;
  const shots = { n: 0 };
  const oldAudio = g.audio;
  g.audio = { play: (n) => { if (n === 'shoot') shots.n++; }, startCrackHiss() { return () => {}; }, setIntensity() {}, setPressure() {}, setDensity() {}, setDim() {}, setWell() {}, setBall() {}, startMusic() {}, stopMusic() {}, muted: false };
  const ft = makeEnemy('mote', p.x + 300, p.y, 1);
  ft.hp = 1e9; ft.maxHp = 1e9;
  g.enemies.push(ft);
  const fireWindow = (glow0, frames) => {
    // b59.44 QA: the pulse timer is the GAME's (updateFiring's this.fireT),
    // not the player's — the old p.fireT reset was a phantom and the window
    // inherited whatever residual the previous section left (it flaked the
    // moment case F's section order changed).
    g.fireT = 0; p.fireT = 0; shots.n = 0;
    g.glow = glow0;
    for (let i = 0; i < frames; i++) { ft.x = p.x + 300; ft.y = p.y; g.update(dt); }
    return shots.n;
  };
  const sb = fireWindow(10, 600);   // not overdrive: base 2.4/s -> ~24 shots
  const sB = fireWindow(100, 600);  // OVERDRIVE: 2.4 x 1.3 -> ~31 shots
  // b59.157 (player ruling): the "+X%" FIRE RATE bonuses ADD too —
  // Frenzy +25% and Wake Field +25% is ×1.5, not ×1.25 × ×1.25 = ×1.5625.
  // (Before the audio restore — the counting stub must be live. 20s windows:
  // ~46 baseline shots, so ±1 shot is ~2% and the 6% compounding gap resolves.)
  const sb2 = fireWindow(10, 1200); // 20s baseline
  p.frenzyT = 20; g.apexChosen.momentum = 'frenzy';
  p.slipT = 20; g.apexChosen.slipstream = 'wakefield';
  const sF = fireWindow(10, 1200);
  p.frenzyT = 0; p.slipT = 0; g.apexChosen.momentum = null; g.apexChosen.slipstream = null;
  g.audio = oldAudio;
  assert(sB > sb && Math.abs(sB / sb - 1.3) < 0.15,
    `F: fever — while OVERDRIVE the pulse runs 1.3x faster (${sB} vs ${sb} shots in 10s)`);
  assert(Math.abs(sF / sb2 - 1.5) < 0.03,
    `F: additive rate — Frenzy +25% and Wake Field +25% is ×1.5, not ×1.5625 (${sF} vs ${sb2} shots in 20s)`);

  // b59.157: the "+X%" MOVE SPEED bonuses ADD too — Slipstream's +30% and
  // War Drum's +25% is ×1.55, not ×1.3 × ×1.25 = ×1.625.
  {
    const { g: gs } = makeGame();
    gs.start();
    const ps = gs.player;
    ps.maxHp = 1e6; ps.hp = 1e6; ps.xpNext = 1e9;
    gs.glow = 0; // no OVERDRIVE in the run
    gs.director.timer = 1e9; gs.director.sieged = true;
    ps.stats.warDrum = 1;
    ps.stats.slipstream = 1;
    const wd = makeEnemy('warden', ps.x + 700, ps.y, 1);
    wd.hp = 1e9; wd.maxHp = 1e9; wd.speed = 0;
    gs.enemies.length = 0; gs.enemies.push(wd);
    gs.update(dt); // the warDrum flag arms off the boss
    ps.slipT = 10; // the wake is live
    const base = ps.stats.speed;
    gs.input.right = true;
    for (let i = 0; i < 30; i++) { wd.x = ps.x + 700; wd.y = ps.y; gs.update(dt); } // 0.5s: the damp has converged
    const v = ps.vx;
    gs.input.right = false;
    assert(v > base * 1.5 && v < base * 1.6,
      `F: additive speed — Slipstream +30% and War Drum +25% is ×1.55, not ×1.625 (${v.toFixed(0)} vs base ${base})`);
  }

  // b59.134 (player: "Once per run revive mutation seems weird and
  // conflicts with revive depth card, remove"): Second Wind is RETIRED —
  // dying at 50+ glow is now just a death (Remembered is the only
  // second chance, and it's a deep card, not a deck roll).
  // b59.133 (player: "the +35% per upgrade should be of the ORIGINAL
  // base size, not a compounding factor"): Heavy Shot's size is
  // derived from the base at the current level.
  {
    const { g: gF2 } = makeGame();
    gF2.start();
    const pF = gF2.player;
    const os = MUTATIONS.find((c) => c.id === 'oversize');
    const base = CFG.weapon.projRadius;
    for (let n = 1; n <= 3; n++) { gF2.mutCount.oversize = n; os.apply(gF2); }
    assert(Math.abs(pF.stats.projRadius - base * (1 + 0.35 * 3)) < 1e-9,
      `F: b59.133 — Heavy Shot size is LINEAR off the base (lv3: ×${(pF.stats.projRadius / base).toFixed(2)}, not the compounding ×${Math.pow(1.35, 3).toFixed(2)})`);
  }
  // b59.157 (player ruling: percentages add): the base DAMAGE stat is
  // additive off the base — Focal Beam +30%/lvl and Heavy Shot +8%/lvl SUM,
  // they don't compound. 2×Focal + 2×Heavy is ×(1 + 0.3·2 + 0.08·2) = ×1.76,
  // not the compounding ×1.3² ×1.08² = ×1.971. (The re-derive reads BOTH
  // levels, so pick order can't skew it.)
  {
    const { g: gFd } = makeGame();
    gFd.start();
    const pd = gFd.player;
    pd.stats.fireRate = 0; // hermetic: no auto-fire
    const beam = MUTATIONS.find((c) => c.id === 'beam');
    const oversize = MUTATIONS.find((c) => c.id === 'oversize');
    for (let n = 0; n < 2; n++) { gFd.mutCount.beam = n + 1; beam.apply(gFd); }
    for (let n = 0; n < 2; n++) { gFd.mutCount.oversize = n + 1; oversize.apply(gFd); }
    const want = CFG.weapon.damage * (1 + 0.3 * 2 + 0.08 * 2);
    assert(Math.abs(pd.stats.damage - want) < 1e-9,
      `F: b59.157 — base damage is additive (2×Focal + 2×Heavy = ×${(want / CFG.weapon.damage).toFixed(2)}, not the compounding ×${(Math.pow(1.3, 2) * Math.pow(1.08, 2)).toFixed(3)}) (${pd.stats.damage})`);
  }
  checkState(g);
  console.log('F novel cards| finisher, flare dash, overload, presence, ward, scorch, feast, fever — all asserted (b59.134: last light retired)');
}

// --- G: death means something (R32) — chained-hurt pain + cause of death ----
{
  const { g, ev } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6; p.stats.presence = 0; p.stats.overload = 0; p.xpNext = 1e9; // no level-ups, no heal
  const dt = 1 / 60;
  const wait = (frames) => { for (let k = 0; k < frames; k++) g.update(dt); }; // real sim time (update clamps dt to 1/30)

  // Chain pain: the 2nd hit inside the window lands +15% harder...
  const h0 = p.hp;
  g.damagePlayer(10, null, false, 'spore');
  const first = h0 - p.hp;
  wait(30);                                 // 0.5s later — inside the 2s window
  const h1 = p.hp;
  g.damagePlayer(10, null, false, 'spore');
  const second = h1 - p.hp;
  assert(Math.abs(first - 10) < 0.01, `G: first hit is unescalated (${first.toFixed(1)})`);
  assert(Math.abs(second - 11.5) < 0.01, `G: 2nd hit in the window escalates +15% (${second.toFixed(1)})`);

  // ...caps at +40%...
  for (let i = 0; i < 6; i++) { wait(30); g.damagePlayer(10, null, false, 'spore'); }
  const h2 = p.hp;
  wait(30);
  g.damagePlayer(10, null, false, 'spore');
  assert(Math.abs((h2 - p.hp) - 14) < 0.01, `G: chain pain caps at +40% (got ${(h2 - p.hp).toFixed(1)})`);

  // ...and decays: after the window a lone hit is unescalated again.
  for (let i = 0; i < 140; i++) g.update(dt); // ~2.3s
  const h3 = p.hp;
  g.damagePlayer(10, null, false, 'spore');
  assert(Math.abs((h3 - p.hp) - 10) < 0.01, `G: chain decays after the window (${(h3 - p.hp).toFixed(1)})`);

  // Cause of death: the killing blow is what the game-over screen names.
  p.hp = 5;
  const mob = makeEnemy('husk', p.x + 20, p.y, 1);
  g.enemies.push(mob);
  g.damagePlayer(20, mob, false);           // a mob's teeth
  assert(g.mode === 'gameover', 'G: the killing blow kills');
  assert(ev.gameover && ev.gameover.cause === 'swarmed by the husks',
    `G: gameover names the cause (${ev.gameover && ev.gameover.cause})`);

  // Every other path classifies (direct causeOf checks — no extra deaths
  // needed). b57: the Warden is named per-world (the shark, the heron, the
  // scorpion …) — the expected strings follow the game's own theme.
  const noun = WARDEN_NOUN[g.theme] || 'Warden';
  assert(g.causeOf({ boss: true }, true) === 'the ' + noun, `G: Warden contact names the Warden (${noun})`);
  assert(g.causeOf(null, true, 'shockwave') === "the " + noun + "'s shockwave", 'G: shockwave is named');
  assert(g.causeOf(null, true, 'spore') === "the " + noun + "'s attack", 'G: Warden spores are named');
  assert(g.causeOf(null, false) === 'the swarm', 'G: mob deaths are named');
  // b59.141: the debug DIE button force-ends the run — its cause must read
  // 'debug', not the stale last-cause (a force-quit isn't a Warden kill).
  {
    const { g: gd, ev: evd } = makeGame(); gd.start();
    gd.lastCause = "the " + (WARDEN_NOUN[gd.theme] || 'Warden') + "'s shockwave"; // a stale hit
    gd.die('debug');
    assert(gd.mode === 'gameover' && evd.gameover && evd.gameover.cause === 'debug',
      `G: the debug force-quit reports 'debug', not the stale cause (${evd.gameover && evd.gameover.cause})`);
    const { g: gn, ev: evn } = makeGame(); gn.start();
    gn.lastCause = "the " + (WARDEN_NOUN[gn.theme] || 'Warden') + "'s shockwave";
    gn.die(); // no override → the last cause stands
    assert(evn.gameover && evn.gameover.cause !== 'debug',
      `G: a natural death keeps its real cause (${evn.gameover && evn.gameover.cause})`);
  }
  checkState(g);
  console.log('G death      | chain pain (escalate/cap/decay) + cause of death — all asserted');
}

// --- H: 1.1 fold-ins (R33) — beacon build-identity tint ----------------------
{
  // (R48: the swallowed-dim-snap subcase is gone with the dim — the Warden
  // no longer has a blind state to swallow into.)
  // Beacon build identity: the ring tints toward the dominant stack
  // (highest count, tie -> most recently picked); no build = classic gold.
  const { g: g2 } = makeGame();
  g2.start();
  const tint = (id) => (MUTATIONS.find((m) => m.id === id) || DEEP_CARDS.find((m) => m.id === id)).tint;
  assert(g2.beaconTint() === null, 'H: beacon — no build = no tint (classic gold)');
  g2.mutCount.beam = 2; g2.lastMut = 'beam';
  assert(g2.beaconTint() === tint('beam'), 'H: beacon — the dominant stack tints the ring');
  g2.mutCount.rapid = 2; g2.lastMut = 'rapid';
  assert(g2.beaconTint() === tint('rapid'), 'H: beacon — a tie goes to the most recent pick');
  g2.mutCount.rapid = 3; g2.lastMut = 'beam';
  assert(g2.beaconTint() === tint('rapid'), 'H: beacon — the higher stack wins, even if not last picked');
  // Inversion floor (FE R33, b59.31: deep cards only — the pool's old max-1s
  // are max-10 now, so a held 1 is an early pick, not an identity).
  g2.mutCount.beam = 5; g2.lastMut = 'beam'; // b59.151: beam is a passive now (max 5)
  g2.mutCount.crown = 1;
  assert(g2.beaconTint() === tint('crown'), 'H: beacon — a held deep card floors the ring under beam-5');
  g2.mutCount.remembered = 1;
  assert(g2.beaconTint() === tint('remembered'), 'H: beacon — the coolest held inversion wins');
  delete g2.mutCount.crown; delete g2.mutCount.remembered;
  assert(g2.beaconTint() === tint('beam'), 'H: beacon — no inversion held = the dominant stack again');
  g2.mutCount.scorch = 1;
  assert(g2.beaconTint() === tint('beam'), 'H: beacon — pool cards no longer floor (all max 8, b59.96)');
  delete g2.mutCount.scorch;
  console.log('H fold-ins   | beacon tint (dominant + inversion floor) — all asserted');
}

// --- I: the deck (b59.31, cut b59.97/b59.100/b59.134/b59.136) — 37 cards
//     (27 active max-8 + 10 passive max-5, b59.151/152/153: Focal Beam +
//     Heavy Shot + Critical Flash join the passive tier), universal mechanical text, a
//     3-way APEX branch at the 8th pick, weighted toward owned ---
{
  const { g } = makeGame();
  g.start();
  // The deck: 37 cards — 38 (b59.134: +Friend +Moons −Second Wind) −
  // Gravity Well (b59.136: the player cut it; its placed-hazard job lives
  // on in Seismic's Faultline apex). The original 26 + the 10-lane
  // expansion, minus Hyper Rounds (FE cut: shot speed is unfeelable in an
  // auto-aim game), plus Seismic Dash, Bloodfurnace, and the Coolant
  // passive (the dash-cooldown lane — the base cooldown doubled, so the
  // old Swift Phase active retired into the dash-POWER lane: Blade Dash).
  // No cost fields (the Lumen gate is gone), no unlock gate.
  assert(MUTATIONS.length === 37, `I: the deck is 37 cards (b59.136: −Gravity Well; was 38) (${MUTATIONS.length})`);
  assert(MUTATIONS.every((m) => m.cost === undefined), 'I: no card carries a Lumen cost');
  for (const id of ['seismic', 'furnace', 'coolant', 'motecall', 'overload', 'presence', 'stride', 'executioner', 'plating', 'hoard', 'capacitor', 'repulse', 'momentum'])
    assert(MUTATIONS.some((m) => m.id === id), `I: new card present (${id})`);
  assert(!MUTATIONS.some((m) => m.id === 'hyper'), 'I: Hyper Rounds retired (FE cut)');
  // b57 late cut: retired cards stay retired.
  assert(!MUTATIONS.some((m) => m.id === 'decoy'), 'I: Phantom retired (dash kept to three effects)');
  assert(!MUTATIONS.some((m) => m.id === 'tag'), 'I: Hunt Mark retired (it was a damage buff)');
  assert(!MUTATIONS.some((m) => m.id === 'darkdrink'), 'I: Dark Drink retired (it paid for being dim)');
  assert(!MUTATIONS.some((m) => m.id === 'seeddash'), 'I: Seed Dash is retired');
  assert(!MUTATIONS.some((m) => m.id === 'lastlight'), 'I: Second Wind (lastlight) retired (b59.134: the revive was a deck roll of Remembered, the earned deep)');
  assert(!MUTATIONS.some((m) => m.id === 'well'), 'I: Gravity Well (well) retired (b59.136: the player cut it — the placed-hazard job moved to Seismic Faultline)');
  assert(MUTATIONS.find((m) => m.id === 'seismic').apex.some((a) => a.id === 'faultline'), 'I: Seismic carries the Faultline apex (Shatter retired with the well)');
  // b59.31 (player): the PASSIVE TIER — the pure-stat lanes (fire rate,
  // move speed, HP, mote reach). Max 5, no branch (the cap IS the cut).
  // b59.97 (player): the XP lane (hoard) and the mote-heal lane (leech)
  // join the tier — their branches are cut.
  const PASSIVE = ['rapid', 'stride', 'bulwark', 'motecall', 'coolant', 'hoard', 'leech', 'beam', 'oversize', 'crit']; // b59.151: +Focal Beam; b59.152: +Heavy Shot; b59.153: +Critical Flash
  for (const id of PASSIVE) {
    const m = MUTATIONS.find((x) => x.id === id);
    assert(m && m.passive === true && m.max === 5 && m.apex === undefined, `I: ${id} is passive (max 5, no branch)`);
  }
  assert(MUTATIONS.filter((m) => m.passive).length === PASSIVE.length, 'I: exactly 10 passives (b59.151/152/153: +Focal Beam, +Heavy Shot, +Critical Flash)');
  // Every ACTIVE card runs to level 8 (b59.96: was 10 — the branch is the
  // 8th pick) with universal mechanical text and exactly THREE apexes.
  // Apex ids are unique per card (the sim keys its hooks on them).
  assert(MUTATIONS.every((m) => typeof m.desc === 'string' && m.desc.length > 0), 'I: every card carries universal desc');
  assert(!MUTATIONS.find((m) => m.id === 'moons').desc.startsWith('Each:'), 'I: b59.162 — the Moons desc no longer leads with "Each:" (player: the Dune Moons prefix is cut)');
  assert(MUTATIONS.every((m) => (typeof m.up === 'string' && m.up.length > 0) || typeof m.up === 'function'), 'I: every card carries universal up');
  // b59.130 (player): Chain Arc's up is LEVEL-AWARE — "+1 hop" appears
  // only on the levels the hop actually lands (4 and 7), never as
  // standing copy; every other level says the +5% alone.
  {
    const am = MUTATIONS.find((m) => m.id === 'arc');
    assert(typeof am.up === 'function', 'I: arc — level-aware up');
    assert(am.up(4).includes('+1 hop') && am.up(7).includes('+1 hop'), 'I: arc — +1 hop is the news at 4 and 7');
    assert(!am.up(3).includes('+1 hop') && !am.up(5).includes('+1 hop') && !am.up(8).includes('+1 hop'), 'I: arc — no hop copy on the other levels');
    assert(am.up(3) === 'Each arc hop hits +5% harder.', 'I: arc — the base up reads standalone (the +5% alone)');
  }
  for (const m of MUTATIONS.filter((m) => !m.passive)) {
    assert(m.max === 8, `I: ${m.id} is max 8`);
    assert(Array.isArray(m.apex) && m.apex.length === 3, `I: ${m.id} has exactly 3 apexes`);
    const ids = m.apex.map((a) => a.id);
    assert(new Set(ids).size === 3, `I: ${m.id} apex ids are unique`);
    for (const a of m.apex)
      assert(typeof a.name === 'string' && typeof a.desc === 'string' && typeof a.apply === 'function', `I: ${m.id}/${a.id} is a full apex entry`);
  }
  // R41: the per-world flavor table (theme engine) — every set covers the
  // full 38-card deck + the Radiance fallback, references no ghost ids, and
  // actually renames (a set matching the base names is a no-op skin, not a
  // world's vocabulary). b59.31: only the NAME is themed — the body text is
  // universal in mutations.js (the old per-world desc is retired).
  const allIds = [...MUTATIONS.map((m) => m.id), 'radiance'];
  const baseName = (id) => { const m = MUTATIONS.find((x) => x.id === id); return m ? m.name : 'Radiance'; };
  for (const [theme, set] of Object.entries(CARD_FLAVOR)) {
    for (const id of allIds)
      assert(set[id] && typeof set[id].name === 'string', `I: flavor — ${theme} covers ${id}`);
    for (const id of Object.keys(set))
      assert(allIds.includes(id), `I: flavor — ${theme} references a real card (${id})`);
    for (const id of allIds)
      assert(set[id].name !== baseName(id) && set[id].name.length <= 20, `I: flavor — ${theme}/${id} is actually renamed`);
  }
  // Maxed cards leave the pool — at 8 for actives, at 5 for passives.
  g.mutCount.split = 8; // Split Shot maxed (via its apex)
  for (let r = 0; r < 200; r++)
    assert(!rollOptions(g).some((m) => m.id === 'split'), 'I: a maxed active never rolls');
  delete g.mutCount.split;
  g.mutCount.rapid = 5; // Rapid Pulse maxed (passive tier)
  for (let r = 0; r < 200; r++)
    assert(!rollOptions(g).some((m) => m.id === 'rapid'), 'I: a maxed passive never rolls');
  delete g.mutCount.rapid;
  // The 1.5x stack weight, measured: with beam owned (1/5, b59.151 passive), beam lands in
  // ~11.8% of 3-draw rolls (weighted, 37-card pool) vs ~7.9% uniform
  // (mean ~158). b59.115 (QA — the gauntlet caught its own flake): the old
  // pin ran the LIVE Math.random against a band whose upper edge was
  // +2.44 sigma (the comment said ±1.8) — a ~0.7%/run flake that fired
  // (297/2000 = +4.2 sigma, once in ~70,000 if the model were the whole
  // story, but the band was simply too tight for the gate it guards).
  // Seeded PRNG: the count is a deterministic GOLDEN value — zero flake,
  // and still ~89 counts away from a uniform-shuffle regression. If the
  // draw implementation changes on purpose, re-pin the constant (same
  // seed, same 2000 rolls).
  const realRandom = Math.random;
  Math.random = mulberry32(0xBEEF);
  g.mutCount.beam = 1;
  let beamRolls = 0;
  for (let r = 0; r < 2000; r++) if (rollOptions(g).some((m) => m.id === 'beam')) beamRolls++;
  Math.random = realRandom;
  assert(beamRolls === 247,
    `I: 1.5x weight — beam in ${beamRolls}/2000 seeded rolls (golden 247 — b59.136 re-pin, 37-card pool, was 208 at 38; a uniform shuffle would be ~158 — re-pin the golden if the draw implementation changed on purpose)`);
  // The APEX FLOW, headless: at count 7 the pick does NOT apply an 8th
  // increment — it opens the branch (b59.96: was count 9 / level 10). The
  // apex pick IS level 8: the card maxes, leaves the pool, and the
  // level-up chain resumes.
  g.mutCount.scorch = 7; // b59.153: crit went passive too — scorch stands in for the apex flow
  g.pendingLevels = 1;
  g.levelUpOptions = [MUTATIONS.find((m) => m.id === 'scorch')];
  g.mode = 'levelup';
  g.chooseMutation(0);
  assert(g.mode === 'apex', 'I: the 8th pick opens the apex screen (mode "apex")');
  assert(g.mutCount.scorch === 7, 'I: the apex screen does NOT apply an 8th increment');
  g.chooseApex(0);
  assert(g.mutCount.scorch === 8, 'I: choosing the apex maxes the card at 8');
  assert(g.apexChosen.scorch === 'slowburn', 'I: the chosen apex is recorded');
  assert(g.mode === 'playing', 'I: the chain resumes after a single pending level');
  for (let r = 0; r < 100; r++)
    assert(!rollOptions(g).some((m) => m.id === 'scorch'), 'I: an apexed card never rolls again');
  // A second pending level: the apex returns to the level-up screen.
  // b59.96: the branch is the 8th pick (count 7).
  g.mutCount.ward = 7;
  g.pendingLevels = 1;
  g.levelUpOptions = [MUTATIONS.find((m) => m.id === 'ward')];
  g.mode = 'levelup';
  g.chooseMutation(0);
  assert(g.mode === 'apex', 'I: apex again for ward');
  g.chooseApex(2);
  assert(g.apexChosen.ward === 'aegis', 'I: the third apex is reachable');
  assert(g.mode === 'playing', 'I: the chain resumes');
  // A PASSIVE's 5th pick applies normally — no branch, the card just maxes.
  g.mutCount.rapid = 4;
  g.pendingLevels = 1;
  g.levelUpOptions = [MUTATIONS.find((m) => m.id === 'rapid')];
  g.mode = 'levelup';
  g.chooseMutation(0);
  assert(g.mode === 'playing' && g.mutCount.rapid === 5, 'I: a passive 5th pick maxes with no branch');
  // b59.157 (player ruling: percentages add): Rapid Pulse's +5%/level is
  // ADDITIVE off the base — maxed (5) is ×1.25, not the compounding
  // ×1.05^5 = ×1.276. (The 5th pick re-derives from the base, so the
  // directly-set count=4 above can't skew it.)
  assert(Math.abs(g.player.stats.fireRate - CFG.weapon.fireRate * 1.25) < 1e-9,
    `I: rapid pulse (b59.157) — +5%/lvl is additive, maxed is x1.25 not x${Math.pow(1.05, 5).toFixed(3)} (${g.player.stats.fireRate})`);
  // b59.157: Knowledge Hoard's +8%/level is ADDITIVE off the base (xpMult 1)
  // — maxed (5) is ×1.40, not the compounding ×1.08^5 = ×1.469.
  {
    const { g: gx } = makeGame();
    gx.start();
    const px = gx.player;
    px.stats.fireRate = 0; // hermetic: no auto-fire
    const hoardCard = MUTATIONS.find((m) => m.id === 'hoard');
    for (let i = 0; i < 5; i++) {
      gx.pendingLevels = 1; gx.levelUpOptions = [hoardCard]; gx.mode = 'levelup';
      gx.chooseMutation(0);
    }
    assert(Math.abs(px.stats.xpMult - 1.4) < 1e-9,
      `I: knowledge hoard (b59.157) — +8%/lvl is additive, maxed is x1.40 not x${Math.pow(1.08, 5).toFixed(3)} (${px.stats.xpMult})`);
  }
  // b59.151: Focal Beam IS the passive now — its 5th pick maxes with no
  // branch (the old apex ceremony is gone with the tier move).
  g.mutCount.beam = 4;
  g.pendingLevels = 1;
  g.levelUpOptions = [MUTATIONS.find((m) => m.id === 'beam')];
  g.mode = 'levelup';
  g.chooseMutation(0);
  assert(g.mode === 'playing' && g.mutCount.beam === 5, 'I: focal beam (b59.151) — the 5th pick maxes with no branch');
  assert(g.apexChosen.beam === undefined, 'I: focal beam (b59.151) — no apex is ever recorded');
  // The two new actives, headless sanity:
  {
    const p = g.player, dt = 1 / 60;
    // Seismic Dash: the dash sends a ground wave — damage + a timed slow.
    p.maxHp = 1e6; p.hp = 1e6;
    p.stats.seismic = 1;
    const se = makeEnemy('mote', p.x + 60, p.y, 1);
    se.hp = 1e4; se.maxHp = 1e4;
    g.enemies.push(se);
    p.dashCd = 0; p.dashActive = false; g.input.dash = true; g.update(dt); g.input.dash = false;
    assert(se.hp < 1e4, `I: seismic — the wave hits (${(1e4 - se.hp).toFixed(0)} dmg)`);
    assert((se.slowT || 0) > 0, 'I: seismic — the wave slows for ~1s');
    g.apexChosen.seismic = 'stomp';
    p.dashCd = 0; p.dashActive = false; g.input.dash = true; g.update(dt); g.input.dash = false;
    assert((se.stunT || 0) > 0, 'I: seismic — the Stomp apex stuns');
    // Tremor: the mark is drawn (render reads markT/tremorN) and COMPOUNDS —
    // each wave hit stacks to 3.
    g.apexChosen.seismic = 'tremor';
    p.dashCd = 0; p.dashActive = false; g.input.dash = true; g.update(dt); g.input.dash = false;
    p.dashCd = 0; p.dashActive = false; g.input.dash = true; g.update(dt); g.input.dash = false;
    assert((se.tremorN || 0) === 2 && (se.markT || 0) > 0, `I: seismic — Tremor stacks (n=${se.tremorN}, markT=${(se.markT || 0).toFixed(2)})`);
    p.stats.seismic = 0; delete g.apexChosen.seismic;
    // Bloodfurnace: below half HP, damage scales with how low you are.
    const fe = makeEnemy('mote', p.x + 60, p.y, 1);
    fe.hp = 1e4; fe.maxHp = 1e4;
    g.enemies.push(fe);
    p.stats.furnace = 3;
    p.hp = p.maxHp * 0.25; g.damageEnemy(fe, 100);
    const low = 1e4 - fe.hp;
    fe.hp = 1e4;
    p.hp = p.maxHp * 0.9; g.damageEnemy(fe, 100);
    const high = 1e4 - fe.hp;
    assert(low > high, `I: furnace — burning low hits harder (${low.toFixed(1)} vs ${high.toFixed(1)})`);
    p.stats.furnace = 0;
    // Coolant (the 5th passive): the base dash cooldown doubled to 1.8; five
    // levels of −10% (of that base) restore the classic 0.9.
    {
      const base = p.stats.dashCdBase;
      assert(Math.abs(base - 1.8) < 1e-6, `I: coolant — the base dash cooldown is the doubled 1.8 (${base})`);
      p.stats.dashCdMax = base; p.stats.dashCdCut = 0;
      const cool = MUTATIONS.find((m) => m.id === 'coolant');
      for (let i = 0; i < 5; i++) cool.apply(g);
      assert(Math.abs(p.stats.dashCdMax - 0.9) < 1e-6, `I: coolant — 5 levels restore the classic 0.9 (${p.stats.dashCdMax})`);
      assert(p.stats.dashCdCut === 5, 'I: coolant — the level counter tracks');
    }
    // Long Dash (b59.112, ex-Blade Dash — the player traded dash DAMAGE
    // for dash LENGTH): +15%/level duration (same speed → farther travel),
    // i-frames last the whole dash (+0.02 keeps the base 0.18s).
    {
      const ld = MUTATIONS.find((m) => m.id === 'phase');
      assert(ld.name === 'Long Dash', `I: long dash — the slot is the length card (${ld.name})`);
      for (let i = 0; i < 8; i++) ld.apply(g); // max level: +120% duration
      assert(Math.abs(p.stats.dashExtend - 1.2) < 1e-6, `I: long dash — 8 levels = +120% (${p.stats.dashExtend})`);
      const bd = makeEnemy('mote', p.x + 30, p.y, 1); // inside the dash reach (32+4), out of contact (18) — nothing else may touch p.invuln
      bd.hp = 1e4; bd.maxHp = 1e4;
      g.enemies.push(bd);
      p.dashCd = 0; p.dashActive = false; p.invuln = 0;
      g.input.dash = true; g.update(dt); g.input.dash = false;
      // the trigger frame already decayed dashT/invuln by dt — assert the
      // FULL window the card promised (distance = speed × time rides dashT).
      assert(Math.abs(p.dashT - (CFG.dash.time * 2.2 - dt)) < 1e-6, `I: long dash — the burst runs 2.2× the base time (${p.dashT.toFixed(3)}s vs ${(CFG.dash.time * 2.2).toFixed(3)}s)`);
      assert(Math.abs(p.invuln - (CFG.dash.time * 2.2 + 0.02 - dt)) < 1e-6, `I: long dash — i-frames last the whole dash (+0.02) (${p.invuln.toFixed(3)}s)`);
      assert(bd.hp === 1e4, 'I: long dash — the base dash hit is retired (b59.127: the dash phases; its teeth are card-owned)');
      p.stats.dashExtend = 0;
    }
  }
  console.log(`I deck        | 37 cards (10 passive max-5 + 27 active max-8, 3-way apexes; b59.151/152/153: Focal Beam + Heavy Shot + Critical Flash → passive), weighted (${beamRolls}/2000) — all asserted`);
}

// --- J: THE DEEP OFFERS (R37; b59.122: the WARDEN KILLS at 5/10/15) ---
{
  const { g } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6; p.stats.presence = 0; p.stats.overload = 0; p.xpNext = 1e9;
  const dt = 1 / 60;

  // b59.122 (player: "deep offer should appear on killing depth 5,10,15
  // warden"): Trigger — the KILL of the WARDEN OF depth 5 (the 5th
  // Warden; not the descent, not a spawn, not any other depth) queues
  // the moment; the 0.7s breath plays out, then it speaks.
  const killWardenAt = (gg, depth) => {
    const w = makeEnemy('warden', gg.player.x + 100, gg.player.y, depth);
    gg.enemies.push(w);
    gg.damageEnemy(w, w.hp + 1);
  };
  g.depth = 5; g.worldPath = ['neon', 'ember', 'frost', 'abyss', 'inkwell'];
  killWardenAt(g, 5);
  assert(g.deepQueued === true, 'J: killing the depth-5 Warden queues the offer');
  for (let i = 0; i < 120 && g.mode !== 'deepchoice'; i++) g.update(dt);
  assert(g.mode === 'deepchoice', `J: the deep speaks after the breath (mode ${g.mode})`);
  assert(DEEP_CARDS.length === 14, `J: the deep holds fourteen cards (${DEEP_CARDS.length})`);
  assert(g.deepOffer.length === 3, `J: the offer draws three (${g.deepOffer.map((c) => c.id).join('/')})`);
  // QA BUG 1 guard: every offered slot is a real card (the NaN-shuffle left
  // undefined slots behind once 6+ deep cards were held).
  assert(g.deepOffer.every((c) => c && c.id), 'J: every offered card is defined');
  // b59.148 (player): the decline slot is GONE — the deep's word is a
  // commitment, one of the three is taken. Out-of-range input is a no-op
  // (the moment stands); the bot takes the safest card offered, the same
  // way it answers Case C.
  g.chooseDeep(3);
  assert(g.mode === 'deepchoice' && g.deepChosen == null, 'J: out-of-range is no branch (b59.148: the decline is gone)');
  pickDeepSafe(g);
  assert(g.deepChosen != null && DEEP_CARDS.some((c) => c.id === g.deepChosen) && g.mode === 'playing',
    `J: one of the three is taken (${g.deepChosen})`);
  // A Warden kill at a non-gate depth offers nothing — the deep speaks
  // only when its 5th / 10th / 15th Warden falls.
  g.depth = 6;
  killWardenAt(g, 6);
  assert(g.deepQueued === false, 'J: a non-gate Warden kill (depth 6) is no offer');
  // b59.122: the retired b59.116 trigger stays dead — the DESCENT into
  // depth 5 offers nothing (the moment is the kill, not the door).
  g.depth = 4;
  g.descendPortal({ theme: 'candy', x: p.x, y: p.y });
  assert(g.depth === 5 && g.deepQueued === false, 'J: descending into depth 5 no longer queues the offer');
  // b59.139 (device: "No projectile / bomb / enemy should continue
  // through portal load"): the door ends the world — seed the old
  // depth's field (a body, a shot, a fuse, a fault line) and the
  // descent swallows it all.
  {
    const { g: gP } = makeGame(); gP.start();
    const pP = gP.player;
    gP.enemies.push(makeEnemy('mote', pP.x + 100, pP.y, 1));
    gP.projectiles.push({ x: pP.x, y: pP.y, vx: 0, vy: 0, life: 5, dmg: 1, radius: 4 });
    gP.bombs.push({ x: pP.x, y: pP.y, fuse: 1 });
    gP.dashFaults.push({ x: pP.x, y: pP.y, ang: 0, t: 1, hit: new Set() });
    gP.dashEmbers.push({ x1: pP.x, y1: pP.y, x2: pP.x + 200, y2: pP.y, t: 1 });
    gP.descendPortal({ theme: 'frost', x: pP.x, y: pP.y });
    assert(gP.enemies.length === 0 && gP.projectiles.length === 0 && gP.bombs.length === 0 && gP.dashFaults.length === 0 && gP.dashEmbers.length === 0,
      'J: the portal load ends the world — no body, shot, fuse, fault line, or ember trail carries through');
  }

  // b59.148 Emberwake (deep): the burning dash trail — the dash's path
  // lingers 4s as a DoT (1× shot per second on the line, INCLUDING the
  // Warden — b59.157 player ruling: "it should hit the warden"), gone after 4s.
  {
    const { g: gE } = makeGame();
    gE.start();
    const pE = gE.player;
    pE.maxHp = 1e6; pE.hp = 1e6; pE.xpNext = 1e9;
    pE.stats.fireRate = 0;
    gE.glow = 0; // the start-of-run OVERDRIVE would tax the DoT math
    DEEP_CARDS.find((c) => c.id === 'emberwake').apply(gE);
    gE.director.timer = 1e9; gE.director.sieged = true;
    gE.input.up = gE.input.down = gE.input.left = gE.input.right = false;
    // Let the dash's own burst (and its push) finish first — the test
    // bodies are placed AFTER the dash, so the push can't drag one off
    // the line mid-test (the push only fires on dash frames).
    gE.input.dash = true; gE.update(dt); // the dash starts on this frame
    // b59.157 (device: "it appears before you dash has finished — make it
    // appear progressively, like a real trail"): mid-dash the trail's end
    // is the BODY, not the predicted endpoint — it grows, it doesn't lead.
    for (let i = 0; i < 3 && pE.dashActive; i++) gE.update(dt);
    const bG = gE.dashEmbers[0];
    const grown = Math.hypot(bG.x2 - bG.x1, bG.y2 - bG.y1);
    const fullG = pE.stats.speed * CFG.dash.speedMul * CFG.dash.time;
    assert(grown < fullG * 0.7 && Math.hypot(bG.x2 - pE.x, bG.y2 - pE.y) <= 20,
      `J: Emberwake — the trail grows with the dash (${grown.toFixed(0)} of ${fullG.toFixed(0)}px, the end tracks the body)`);
    for (let i = 0; pE.dashActive && i < 30; i++) gE.update(dt);
    gE.input.dash = false;
    assert(gE.dashEmbers.length === 1 && Math.hypot(gE.dashEmbers[0].x2 - gE.dashEmbers[0].x1, gE.dashEmbers[0].y2 - gE.dashEmbers[0].y1) > 10,
      'J: Emberwake — the dash leaves a burning trail (the dash path)');
    assert(gE.dashEmbers[0].t > CFG.deep.emberwake.dur - 0.5 && gE.dashEmbers[0].t <= CFG.deep.emberwake.dur,
      `J: Emberwake — the trail is armed for 4s (t ${gE.dashEmbers[0].t.toFixed(2)})`);
    const bE = gE.dashEmbers[0];
    const mxE = (bE.x1 + bE.x2) / 2, myE = (bE.y1 + bE.y2) / 2;
    let lxE = bE.x2 - bE.x1, lyE = bE.y2 - bE.y1;
    const llE = Math.hypot(lxE, lyE) || 1; lxE /= llE; lyE /= llE;
    const nxE = -lyE, nyE = lxE; // the line's unit normal
    const onLine = makeEnemy('mote', mxE + nxE * 10, myE + nyE * 10, 1); // inside the 84px band (b59.157: halfW 42 = 2× the player's drawn diameter)
    onLine.speed = 0; onLine.hp = 1e9; onLine.maxHp = 1e9;
    const offLine = makeEnemy('mote', mxE - nxE * 100, myE - nyE * 100, 1); // well outside (b59.157: the band doubled)
    offLine.speed = 0; offLine.hp = 1e9; offLine.maxHp = 1e9;
    const bossOnLine = makeEnemy('mote', mxE + nxE * 8, myE + nyE * 8, 1);
    bossOnLine.speed = 0; bossOnLine.boss = true; bossOnLine.hp = 1e9; bossOnLine.maxHp = 1e9;
    gE.enemies.length = 0; gE.enemies.push(onLine, offLine, bossOnLine);
    for (let i = 0; i < 60; i++) { gE.enemies.length = 0; gE.enemies.push(onLine, offLine, bossOnLine); gE.update(dt); }
    const burned = 1e9 - onLine.hp;
    assert(Math.abs(burned - pE.stats.damage) < pE.stats.damage * 0.1, `J: Emberwake — a creature on the line pays 1× shot per second (${burned.toFixed(1)} vs ${pE.stats.damage})`);
    assert(offLine.hp === 1e9, 'J: Emberwake — the burn stays on the line (100px out is unscathed)');
    // b59.157 (player: "it should hit the warden"): the Warden is NOT exempt
    // — the trail is a lingering hazard, the boss burns like anything else.
    assert(Math.abs((1e9 - bossOnLine.hp) - pE.stats.damage) < pE.stats.damage * 0.1,
      `J: Emberwake — the Warden (boss) burns for 1× shot per second (${(1e9 - bossOnLine.hp).toFixed(1)} vs ${pE.stats.damage})`);
    // Burn it out: the trail ends at 4s, and the embers stop biting with it.
    let guardE = 0;
    while (gE.dashEmbers.length && guardE++ < 300) { gE.enemies.length = 0; gE.enemies.push(onLine, offLine, bossOnLine); gE.update(dt); }
    assert(gE.dashEmbers.length === 0, 'J: Emberwake — the trail burns out (4s, then gone)');
    const atEnd = 1e9 - onLine.hp;
    for (let i = 0; i < 30; i++) { gE.enemies.length = 0; gE.enemies.push(onLine, offLine, bossOnLine); gE.update(dt); }
    assert(1e9 - onLine.hp === atEnd, 'J: Emberwake — the embers stop biting once the line is gone');
  }

  // b59.116: the 10th and 15th gates speak again; a taken card leaves the
  // pool. (Separate game: the main 'g' stays clean for the deterministic
  // card probes below.)
  {
    const { g: g6 } = makeGame();
    g6.start();
    const p6 = g6.player;
    p6.maxHp = 1e6; p6.hp = 1e6; p6.stats.presence = 0; p6.stats.overload = 0; p6.xpNext = 1e9;
    g6.depth = 10; g6.worldPath = ['neon', 'ember', 'frost', 'abyss', 'inkwell', 'candy', 'garden', 'storm', 'crystal', 'numbers'];
    killWardenAt(g6, 10);
    assert(g6.deepQueued === true, 'J: killing the depth-10 Warden queues the second offer');
    for (let i = 0; i < 120 && g6.mode !== 'deepchoice'; i++) g6.update(dt);
    assert(g6.mode === 'deepchoice' && g6.deepOffer.length === 3, `J: the deep speaks at the 10 (mode ${g6.mode})`);
    assert(g6.deepOffer.every((c) => c && c.id), 'J: every offered card is defined (2nd offer)');
    const took = g6.deepOffer[0].id;
    g6.chooseDeep(0);
    assert(g6.deepChosen === took, `J: a deep pick resolves (${took})`);
    g6.depth = 15;
    killWardenAt(g6, 15);
    for (let i = 0; i < 120 && g6.mode !== 'deepchoice'; i++) g6.update(dt);
    assert(g6.mode === 'deepchoice', `J: the 15th Warden kill speaks a third time (mode ${g6.mode})`);
    assert(g6.deepOffer.every((c) => c && c.id), 'J: every offered card is defined (3rd offer)');
    assert(!g6.deepOffer.some((c) => c.id === took), `J: a taken card leaves the pool (${took} not re-offered)`);
    g6.chooseDeep(0);
    assert(g6.deepChosen === g6.deepOffer[0].id && g6.mode === 'playing', `J: the third offer is answered (one is taken, ${g6.deepChosen})`);
  }

  // The beacon reads deep cards like pool cards: the old pool-only lookup
  // returned undefined for them and threw on `c.hue` — and beaconTint() runs
  // every rendered frame, so the browser loop froze the moment a deep card
  // was held (the R33-class blocker, re-introduced by the R37 floor list).
  for (const c of DEEP_CARDS) {
    const { g: gt } = makeGame();
    gt.start();
    gt.mutCount[c.id] = 1;
    assert(typeof gt.beaconTint() === 'string', `J: beacon tint valid holding ${c.id} (no throw)`);
  }

  // Wadded Shot (b59.112, deep, ex-Nova Crown): the salvo FUSES into one
  // round — 2× the sum of every shot's damage (fan + homing) at the sum of
  // their sizes. The gun STAYS: a wadded shot IS a shot (unlike the retired
  // nova, which replaced the pulse).
  {
    const save = { damage: p.stats.damage, projCount: p.stats.projCount, seeker: p.stats.seeker, projRadius: p.stats.projRadius, crit: p.stats.crit, fireRate: p.stats.fireRate, overload: p.stats.overload };
    p.stats.wadded = 1; p.stats.damage = 12;
    p.stats.projCount = 3; p.stats.seeker = 1; p.stats.crit = 0;
    p.stats.projRadius = 5; p.stats.overload = 0;
    g.streakMult = 0; g.glow = 50; g.motes.length = 0; // 50 = NOT overdrive: the 2× baseline stays clean
    p.stats.fireRate = 0; // hermetic: no auto-fire (the manual salvo is the only shot)
    g.projectiles.length = 0;
    const wk = makeEnemy('mote', p.x + 80, p.y, 1);
    wk.hp = 1e6; wk.maxHp = 1e6; wk.speed = 0;
    g.enemies.push(wk);
    g.fireSalvo(wk);
    assert(g.projectiles.length === 1, `J: wadded — the whole salvo is ONE round (${g.projectiles.length})`);
    const wpr = g.projectiles[0];
    assert(wpr.radius === 4 * 5, `J: wadded — the round is the SUM of its shots' sizes (r=${wpr.radius} = 4×5)`);
    // b59.117: the homing bolt rides in at its HALF share (base bolt = half
    // damage; no Hunter apex here) — 2× the sum of what the salvo carried.
    assert(Math.abs(wpr.dmg - 2 * 12 * (3 + 0.5)) < 0.01, `J: wadded — the round carries 2× the SUM of their damage (${wpr.dmg.toFixed(1)} = 2×42, the bolt at half)`);
    const hpBefore = wk.hp;
    let guard = 0;
    while (g.projectiles.length && guard++ < 60) g.update(dt); // the round flies and lands
    assert(Math.abs((hpBefore - wk.hp) - 84) < 0.01, `J: wadded — the round strikes for exactly its carried damage (delta ${(hpBefore - wk.hp).toFixed(1)})`);
    Object.assign(p.stats, save);
    p.stats.wadded = 0;
  }
  // Remembered: shatter, not die — burn all glow, be absent, re-form at half.
  // b59.157 QA: HERMETIC — a fresh game. The shared Case J game's prior
  // subtests left non-deterministic state (a leftover Ward / velocity) that
  // occasionally blocked the death frame, flaking the shatter ~5%. A clean
  // game isolates the mechanic under test.
  {
    const { g: gR } = makeGame();
    gR.start();
    const pR = gR.player;
    // b59.157 (player): the card now grants TWO shatters (3 → 2), shown as two
    // hearts next to the HP bar. Provision the same count the card would.
    assert(CFG.deep.shatters === 2, 'J: remembered — the card grants two shatters (b59.157 player call)');
    pR.stats.remembered = 1; pR.shattersLeft = CFG.deep.shatters;
    pR.absentT = 0; gR.glow = 60; pR.invuln = 0; pR.hp = 1;
    gR.damagePlayer(5, null);
    assert(gR.mode === 'playing' && pR.absentT > 3.5, 'J: remembered — death shatters, not dies');
    assert(gR.glow === 0 && pR.shattersLeft === CFG.deep.shatters - 1, 'J: remembered — the shatter burns all glow, costs one shatter');
    for (let i = 0; i < 300 && pR.absentT > 0; i++) gR.update(dt); // the 4s of absence (world runs on)
    assert(pR.absentT === 0 && pR.hp === Math.ceil(pR.maxHp * 0.5), 'J: remembered — re-forms at half hp');
    assert(pR.invuln > 2.5, 'J: remembered — 3s of invulnerability out of the shatter');
    // b59.157 (player: "remove the requirements to need drive to not die"): the
    // 20-drive floor is GONE — the card only ever said "burning all your drive"
    // (a cost), never a minimum. Under 20 glow it STILL shatters, burning the
    // low glow. The real death gate is now purely "no shatters left".
    pR.shattersLeft = 1; pR.invuln = 0; gR.glow = 10; pR.hp = 1;
    gR.damagePlayer(5, null);
    assert(gR.mode === 'playing' && pR.absentT > 3.5 && gR.glow === 0 && pR.shattersLeft === 0,
      'J: remembered — no drive floor (b59.157): under 20 glow it still shatters, burning the low glow');
    for (let i = 0; i < 300 && pR.absentT > 0; i++) gR.update(dt); // re-form
    pR.invuln = 0; pR.hp = 1; gR.glow = 60; // full drive, but no shatters left
    gR.damagePlayer(5, null);
    assert(gR.mode === 'gameover', 'J: remembered — with no shatters left, death is death (even at full drive)');
  }

  // Hard Light: the inverse of case D's starve — no decay, kills feed +2.
  const { g: g4 } = makeGame();
  g4.start();
  const p4 = g4.player;
  p4.maxHp = 1e6; p4.hp = 1e6; p4.stats.presence = 0; p4.stats.overload = 0; p4.xpNext = 1e9; p4.stats.damage = 0; // no kills
  p4.stats.hardlight = 1;
  g4.glow = 100;
  for (let i = 0; i < 600; i++) g4.update(dt); // 10s, zero kills
  assert(g4.glow === 100 && g4.overdrive === true, `J: hard light — the light never fades (glow ${g4.glow})`);
  g4.glow = 50;
  const h1 = makeEnemy('mote', p4.x + 10, p4.y, 1);
  g4.enemies.push(h1);
  g4.damageEnemy(h1, 1e9);
  assert(Math.abs(g4.glow - 52) < 0.5, `J: hard light — a kill feeds +2, not +8 (${g4.glow.toFixed(1)})`);

  // Nova Step (the 4th deep card, b59.31): the dash DETONATES — 6× shot
  // damage within 200px.
  {
    const { g: g5 } = makeGame();
    g5.start();
    const p5 = g5.player;
    p5.maxHp = 1e6; p5.hp = 1e6; p5.stats.presence = 0; p5.stats.overload = 0; p5.xpNext = 1e9; p5.stats.damage = 10;
    g5.glow = 50; g5.motes.length = 0; // 50 = NOT overdrive: the 6× baseline stays clean (R48)
    p5.stats.novaStep = 1;
    const mk5 = (dx) => { const m = makeEnemy('mote', p5.x + dx, p5.y, 1); m.hp = m.maxHp = 1e4; g5.enemies.push(m); return m; };
    const n1 = mk5(150), n2 = mk5(400);
    p5.dashCd = 0; p5.dashActive = false; g5.input.dash = true; g5.update(dt); g5.input.dash = false;
    assert(Math.abs(n1.hp - (1e4 - 60)) < 0.01, `J: nova step — the dash detonates for 6× in range (${n1.hp})`);
    assert(n2.hp === 1e4, 'J: nova step — nothing beyond the 200px radius');
    // The burst is ONCE per dash: dashHit() ticks every frame of the dash,
    // so the remaining frames must not re-fire (FE round 3: the ungated
    // version shipped ~10× per dash; a 1-frame probe can't catch it).
    const hpOnce = n1.hp;
    p5.stats.damage = 0; g5.projectiles.length = 0; // keep the auto-pulse harmless
    for (let i = 0; i < 6 && p5.dashActive; i++) g5.update(dt);
    assert(n1.hp === hpOnce, `J: nova step — the burst does not re-fire across the dash (${n1.hp})`);
  }

  // b59.51 (player: "check in all cases the copy is treated as a first
  // class player"): the echo is a full body — its own wave, its own
  // detonation, its own magnet and belly, its own throes, its own floor bomb.
  {
    const { g: g6 } = makeGame();
    g6.start();
    const p6 = g6.player;
    p6.maxHp = 1e6; p6.hp = 1e6; p6.stats.presence = 0; p6.stats.overload = 0; p6.xpNext = 1e9; p6.stats.damage = 10;
    g6.glow = 50; g6.motes.length = 0;
    DEEP_CARDS.find((c) => c.id === 'simulacrum').apply(g6);
    const e6 = p6.echo;
    const dash6 = () => { p6.dashCd = 0; p6.dashActive = false; g6.input.dash = true; g6.update(dt); g6.input.dash = false; };
    // (a) Seismic: the wave rolls out of BOTH feet — a mote inside ONLY the
    // echo's radius is hit, and two rings bloom.
    p6.stats.seismic = 1;
    const sw = makeEnemy('mote', e6.x + 60, e6.y, 1); sw.hp = sw.maxHp = 1e4; sw.speed = 0;
    g6.enemies.push(sw);
    const rings0 = g6.dashShocks.length;
    dash6();
    assert(sw.hp < 1e4, `J: simulacrum/first-class — the seismic wave reaches around the ECHO (${(1e4 - sw.hp).toFixed(0)} dmg)`);
    assert(g6.dashShocks.length === rings0 + 2, `J: simulacrum/first-class — BOTH feet draw their shockwave ring (${g6.dashShocks.length - rings0} rings)`);
    p6.stats.seismic = 0;
    // (b) Nova Step: each body detonates on its OWN gate — a mote inside
    // ONLY the echo's nova takes the echo's 6×.
    p6.stats.novaStep = 1;
    const nv = makeEnemy('mote', e6.x + 150, e6.y, 1); nv.hp = nv.maxHp = 1e4; nv.speed = 0;
    g6.enemies.push(nv);
    dash6();
    assert(Math.abs(nv.hp - (1e4 - 60)) < 0.01, `J: simulacrum/first-class — the ECHO detonates its own Nova Step (${nv.hp})`);
    assert(p6.novaFired && e6.novaFired, 'J: simulacrum/first-class — one burst per body, each on its own gate');
    p6.stats.novaStep = 0;
    // (c) Delayed Fuse: both floor spots go live — two bombs.
    p6.stats.dashBomb = 1;
    const bombs0 = g6.bombs.length;
    dash6();
    assert(g6.bombs.length === bombs0 + 2, `J: simulacrum/first-class — BOTH floor spots arm (${g6.bombs.length - bombs0} bombs)`);
    p6.stats.dashBomb = 0;
    // (d) Motes: the echo has its OWN magnet and belly — a mote beside the
    // echo (182px from the main, outside the 90px magnet) is eaten.
    for (const e of g6.enemies) e.dead = true;
    const mo = makeMote(e6.x + 70, e6.y, 1, CFG.palette.mote);
    g6.motes.push(mo);
    for (let i = 0; i < 180 && !mo.dead; i++) g6.update(dt);
    assert(mo.dead, 'J: simulacrum/first-class — the echo magnets and eats a mote the main cannot reach');
    // (e) Death Throes: EITHER body on its last fumes lights the spike.
    p6.stats.deathThroes = 1;
    const th = makeEnemy('mote', p6.x + 40, p6.y, 1); th.hp = th.maxHp = 1e6;
    g6.enemies.push(th);
    p6.hp = 1e6;               // the main is full
    e6.hp = 1; e6.maxHp = 1e6; // the echo is on its last fumes
    const before = th.hp;
    g6.damageEnemy(th, 100);
    assert(before - th.hp > 190, `J: simulacrum/first-class — Death Throes lights on the ECHO's last fumes (${(before - th.hp).toFixed(0)} vs 100 base)`);
    p6.stats.deathThroes = 0;
  }

  // b59.31: the five new deep cards, headless sanity.
  {
    const { g: g7 } = makeGame();
    g7.start();
    const p7 = g7.player;
    p7.maxHp = 1e6; p7.hp = 1e6; p7.stats.presence = 0; p7.stats.overload = 0; p7.xpNext = 1e9; p7.stats.damage = 10;
    g7.glow = 50; g7.motes.length = 0; // 50 = NOT overdrive
    g7.update(dt); // settle frame: the game boots at glow 100 (OD) — let the flag recompute
    // Deadfall: a kill detonates — 2× shot within 80px.
    p7.stats.deadfall = 1;
    const d1 = makeEnemy('mote', p7.x + 30, p7.y, 1); d1.hp = d1.maxHp = 10;
    const d2 = makeEnemy('mote', p7.x + 60, p7.y, 1); d2.hp = d2.maxHp = 1e4;
    g7.enemies.push(d1, d2);
    g7.damageEnemy(d1, 1e9);
    assert(Math.abs(d2.hp - (1e4 - 20)) < 0.01, `J: deadfall — the kill detonates 2× at the neighbour (${d2.hp.toFixed(1)})`);
    p7.stats.deadfall = 0;
    // Relentless: the beacon outlives the window and survives a hit.
    p7.stats.relentless = 1;
    g7.streak = 10; g7.streakT = 0;
    for (let i = 0; i < 200; i++) g7.update(dt); // ~3.3s > the 2.6s window
    assert(g7.streak === 10, 'J: relentless — the beacon outlives the window');
    p7.invuln = 0; g7.damagePlayer(1, null);
    assert(g7.streak === 10, 'J: relentless — a hit does not break the beacon');
    p7.stats.relentless = 0;
    // War Drum: while a Warden lives, hits land +50% harder.
    p7.stats.warDrum = 1;
    const wd = makeEnemy('warden', p7.x + 100, p7.y, 1); g7.enemies.push(wd);
    for (let i = 0; i < 5; i++) g7.update(dt);
    assert(g7.warDrum === true, 'J: war drum — the flag is live while a Warden lives');
    const wdt = makeEnemy('mote', p7.x + 10, p7.y, 1); wdt.hp = wdt.maxHp = 1e4; g7.enemies.push(wdt);
    g7.damageEnemy(wdt, 100);
    const drummed = 1e4 - wdt.hp;
    wd.dead = true; g7.enemies = g7.enemies.filter((e) => e !== wd);
    for (let i = 0; i < 5; i++) g7.update(dt);
    assert(g7.warDrum === false, 'J: war drum — the flag drops with the Warden');
    wdt.hp = 1e4;
    g7.damageEnemy(wdt, 100);
    const flat = 1e4 - wdt.hp;
    assert(Math.abs(drummed - flat * 1.5) < 0.01, `J: war drum — +50% while the Warden lives (${drummed.toFixed(1)} vs ${flat.toFixed(1)})`);
    p7.stats.warDrum = 0;
    // Death Throes: below 10% HP, hits double.
    p7.stats.deathThroes = 1;
    const dt1 = makeEnemy('mote', p7.x + 10, p7.y, 1); dt1.hp = dt1.maxHp = 1e4; g7.enemies.push(dt1);
    p7.hp = p7.maxHp * 0.05;
    g7.damageEnemy(dt1, 100);
    const low2 = 1e4 - dt1.hp;
    p7.hp = p7.maxHp * 0.9;
    dt1.hp = 1e4;
    g7.damageEnemy(dt1, 100);
    const high2 = 1e4 - dt1.hp;
    assert(Math.abs(low2 - high2 * 2) < 0.01, `J: death throes — below 10% HP the hits double (${low2.toFixed(1)} vs ${high2.toFixed(1)})`);
    p7.stats.deathThroes = 0; p7.hp = p7.maxHp;
    // Trickster's Bargain: the pick halves the living field and the player;
    // creatures spawned while held arrive halved.
    const bm0 = p7.maxHp;
    const b1 = makeEnemy('mote', p7.x + 30, p7.y, 1); g7.enemies.push(b1);
    for (let i = 0; i < 2; i++) g7.update(dt);
    const b1base = b1.maxHp;
    DEEP_CARDS.find((c) => c.id === 'bargain').apply(g7);
    assert(p7.maxHp === Math.ceil(bm0 * 0.5), `J: bargain — the player's pool halves (${bm0} → ${p7.maxHp})`);
    assert(b1.maxHp === Math.ceil(b1base * 0.5), 'J: bargain — the living field halves on the pick');
    const b2 = makeEnemy('mote', p7.x + 30, p7.y, 1); g7.enemies.push(b2);
    for (let i = 0; i < 2; i++) g7.update(dt);
    assert(b2.maxHp === Math.ceil(b1base * 0.5), 'J: bargain — new creatures arrive halved');
  }

  // b59.131 (player: "also half the efficacy of all health increases
  // (already taken and future)"): the bargain FOLDS the gains the pool
  // already collected (Chitin tracks them in hpGain) — and future Chitin
  // picks run at half rate.
  {
    const { g: gJ } = makeGame();
    gJ.start();
    const pJ = gJ.player;
    pJ.maxHp = 1e6; pJ.hp = 1e6; pJ.xpNext = 1e9;
    const chit = MUTATIONS.find((c) => c.id === 'bulwark');
    chit.apply(gJ); chit.apply(gJ);
    const gain0 = pJ.hpGain, max0 = pJ.maxHp;
    assert(gain0 > 0, `J: bargain — Chitin tracks the collected gains (hpGain ${gain0})`);
    DEEP_CARDS.find((c) => c.id === 'bargain').apply(gJ);
    assert(pJ.maxHp === Math.ceil((max0 - Math.floor(gain0 * 0.5)) * 0.5),
      `J: bargain — the collected gains fold to half efficacy, THEN the soul-half (${max0} → ${pJ.maxHp})`);
    assert(pJ.hpGain === Math.ceil(gain0 * 0.5), `J: bargain — hpGain tracks the surviving gains (${pJ.hpGain})`);
    const max1 = pJ.maxHp;
    const full = Math.round(max1 * 1.25 + 10) - max1;
    chit.apply(gJ);
    assert(pJ.maxHp === max1 + Math.ceil(full * 0.5),
      `J: bargain — future Chitin growth runs at half rate (${(pJ.maxHp - max1).toFixed(1)} vs ${full.toFixed(1)} full)`);
  }

  // b59.132 (device: "the half-life deep card + simulacrum doesn't give
  // each simulacrum half health as it should"): the fold + soul-half act
  // on the WHOLE pool (main + echo) and re-split — each body carries
  // exactly half, and the order (bargain→simulacrum vs simulacrum→
  // bargain) can't change the result.
  {
    const chit = MUTATIONS.find((c) => c.id === 'bulwark');
    const prep = (g) => {
      const p = g.player;
      p.maxHp = 200; p.hp = 200; p.xpNext = 1e9;
      chit.apply(g); chit.apply(g);
    };
    const { g: gK } = makeGame(); gK.start(); prep(gK);
    DEEP_CARDS.find((c) => c.id === 'simulacrum').apply(gK);
    const pK = gK.player;
    const preTotal = pK.maxHp + pK.echo.maxHp, preGain = pK.hpGain + pK.echo.hpGain;
    DEEP_CARDS.find((c) => c.id === 'bargain').apply(gK);
    assert(pK.maxHp === pK.echo.maxHp,
      `J: bargain+simulacrum — the fold re-splits EVEN (${pK.maxHp}/${pK.echo.maxHp})`);
    assert(pK.maxHp + pK.echo.maxHp === Math.ceil((preTotal - Math.floor(preGain * 0.5)) * 0.5),
      `J: bargain+simulacrum — the WHOLE pool pays (fold + soul-half, got ${pK.maxHp + pK.echo.maxHp})`);
    assert(pK.hpGain + pK.echo.hpGain === Math.ceil(preGain * 0.5),
      `J: bargain+simulacrum — the surviving gains split across both bodies (${pK.hpGain + pK.echo.hpGain})`);
    // the other order: bargain first, then the split — the same result.
    const { g: gL } = makeGame(); gL.start(); prep(gL);
    DEEP_CARDS.find((c) => c.id === 'bargain').apply(gL);
    DEEP_CARDS.find((c) => c.id === 'simulacrum').apply(gL);
    const pL = gL.player;
    assert(pL.maxHp === pK.maxHp && pL.echo.maxHp === pK.echo.maxHp,
      `J: bargain+simulacrum — order-independent (${pL.maxHp}/${pL.echo.maxHp} vs ${pK.maxHp}/${pK.echo.maxHp})`);
  }

  // b59.136 (device: "health increases picked up after simulacrum just
  // seem to go to one of them, rather than being split"): Chitin reads the
  // WHOLE pool and the grant SPLITS across both bodies — the heal splits
  // too (13 + 12 = the card's 25), and the collected gains track per body
  // (the bargain's fold reads them).
  {
    const { g: gC } = makeGame(); gC.start();
    const pC = gC.player;
    pC.maxHp = 100; pC.hp = 100; pC.xpNext = 1e9;
    DEEP_CARDS.find((c) => c.id === 'simulacrum').apply(gC);
    const m0 = pC.maxHp, e0 = pC.echo.maxHp, h0 = pC.hp, eh0 = pC.echo.hp;
    MUTATIONS.find((c) => c.id === 'bulwark').apply(gC);
    assert(pC.maxHp > m0 && pC.echo.maxHp > e0,
      `J: chitin/simulacrum — the max-HP gain SPLITS across both bodies (${pC.maxHp}/${pC.echo.maxHp})`);
    const expect = Math.round((m0 + e0) * 1.25 + 10) - (m0 + e0);
    assert((pC.maxHp - m0) + (pC.echo.maxHp - e0) === expect,
      `J: chitin/simulacrum — the POOL grows by the card's +25% (${(pC.maxHp - m0) + (pC.echo.maxHp - e0)} vs ${expect})`);
    assert((pC.hp - h0) + (pC.echo.hp - eh0) === 25,
      `J: chitin/simulacrum — the heal splits too (${(pC.hp - h0)} + ${(pC.echo.hp - eh0)} = the card's 25)`);
    assert((pC.hpGain || 0) + (pC.echo.hpGain || 0) === expect,
      'J: chitin/simulacrum — the collected gains track per body (the bargain fold reads them)');
  }

  // b59.131 (player): THE RE-ROLL — the build is unwritten: every
  // mutation selected so far (picks AND apexes) is undone, and the deck
  // re-deals 1.5× the count at random (automatic). Deep cards are a
  // separate commitment — they survive, and so do position/level/XP.
  {
    const { g: g10 } = makeGame();
    g10.start();
    const p10 = g10.player;
    p10.xpNext = 1e9;
    const chit = MUTATIONS.find((c) => c.id === 'bulwark');
    chit.apply(g10); chit.apply(g10);
    g10.picks.push({ t: 'm', id: 'bulwark' }, { t: 'm', id: 'bulwark' });
    DEEP_CARDS.find((c) => c.id === 'deadfall').apply(g10); g10.mutCount.deadfall = 1;
    g10.picks.push({ t: 'd', id: 'deadfall' });
    const lvl0 = p10.level, xp0 = p10.xp, x0 = p10.x, y0 = p10.y;
    DEEP_CARDS.find((c) => c.id === 'reroll').apply(g10);
    g10.mutCount.reroll = 1; // chooseDeep stamps the ownership
    g10.picks.push({ t: 'd', id: 'reroll' }); // and logs the pick
    const dealt = g10.picks.filter((pk) => pk.t === 'm' || pk.t === 'a');
    assert(dealt.length === Math.round(2 * 1.5), `J: re-roll — the deck re-deals 1.5× the old count (${dealt.length} for 2 old picks)`);
    const dPicks = g10.picks.filter((pk) => pk.t === 'd');
    assert(dPicks.length === 2 && dPicks.some((pk) => pk.id === 'deadfall') && dPicks.some((pk) => pk.id === 'reroll'),
      'J: re-roll — the deep commitments (incl. the re-roll) survive the unwind, the old picks are gone');
    assert(g10.player.stats.deadfall === 1, 'J: re-roll — the deep commitment stat flag survives the unwind');
    assert(p10.level === lvl0 && p10.xp === xp0 && p10.x === x0 && p10.y === y0, 'J: re-roll — the run is yours (level/XP/position survive)');
    const mutTotal = Object.entries(g10.mutCount).filter(([k]) => !DEEP_CARDS.some((c) => c.id === k)).reduce((a, [, v]) => a + v, 0);
    assert(mutTotal === dealt.length, `J: re-roll — the old build is unwound (the new build holds exactly ${dealt.length} picks)`);
    // the round-trip: the deal is logged picks — a restored run replays the
    // SAME hand (the card itself would re-deal a different one).
    const snap = g10.serializeRun();
    const { g: g11 } = makeGame();
    g11.start();
    g11.restoreRun(snap);
    assert(g11.picks.filter((pk) => pk.t === 'm' || pk.t === 'a').length === dealt.length,
      'J: re-roll — the restored run replays the same deal');
    assert(g11.mutCount.reroll === 1 && g11.player.stats.deadfall === 1,
      'J: re-roll — the restored run holds the re-roll and the deep commitment');
    assert(g11.player.maxHp === p10.maxHp && g11.player.hpGain === p10.hpGain,
      `J: re-roll — the restored build equals the live one (maxHp ${g11.player.maxHp}, hpGain ${g11.player.hpGain})`);
  }

  // b59.32: Simulacrum — the tenth deep card. You are two.
  {
    const { g: g8 } = makeGame();
    g8.start();
    const p8 = g8.player;
    p8.maxHp = 100; p8.hp = 100; p8.stats.presence = 0; p8.stats.overload = 0; p8.xpNext = 1e9;
    g8.glow = 50; g8.motes.length = 0; g8.update(dt); // settle: boots at glow 100 (OD)
    DEEP_CARDS.find((c) => c.id === 'simulacrum').apply(g8);
    assert(p8.maxHp === 50 && p8.echo && p8.echo.maxHp === 50, `J: simulacrum — the pool splits (${p8.maxHp} + ${p8.echo && p8.echo.maxHp})`);
    assert(p8.hp === 50 && p8.echo.hp === 50, 'J: simulacrum — current HP splits too (total preserved)');
    // near-invincible pools for the firing window (the targets chase; Case-J convention)
    p8.maxHp = 1e6; p8.hp = 1e6; p8.echo.maxHp = 1e6; p8.echo.hp = 1e6;
    // the echo mirrors the main at a fixed offset
    p8.x = 300; g8.update(dt);
    assert(p8.echo.x === p8.x + CFG.deep.simulacrum.offset && p8.echo.y === p8.y,
      `J: simulacrum — the echo mirrors at a fixed offset (x ${p8.echo.x})`);
    // both bodies fire — each aiming at its OWN nearest threat.
    // mA sits LEFT of the main, eB RIGHT of the echo: the main's nearest is
    // mA, the echo's is eB. Both are pinned (speed 0) so the identity holds
    // for the whole window (40/100 distances, offset-independent).
    const mA = makeEnemy('mote', p8.x - 40, p8.y, 1); mA.hp = mA.maxHp = 1e6; mA.speed = 0;
    const eB = makeEnemy('mote', p8.echo.x + 40, p8.y, 1); eB.hp = eB.maxHp = 1e6; eB.speed = 0;
    g8.enemies.push(mA, eB);
    const calls = [];
    const origFire = g8.fireSalvo.bind(g8);
    g8.fireSalvo = (t, ox, oy) => { calls.push({ ox: ox !== undefined ? ox : g8.player.x, t }); return origFire(t, ox, oy); };
    for (let i = 0; i < 120; i++) g8.update(dt); // 2s — several salvos per body
    g8.fireSalvo = origFire;
    const off = CFG.deep.simulacrum.offset;
    const mainCalls = calls.filter((c) => Math.abs(c.ox - p8.x) < 2);
    const echoCalls = calls.filter((c) => Math.abs(c.ox - (p8.x + off)) < 2);
    assert(mainCalls.length > 0 && echoCalls.length > 0,
      `J: simulacrum — both bodies fire (${mainCalls.length} main / ${echoCalls.length} echo)`);
    // each body's first salvo goes at ITS nearest threat (pinned targets:
    // the ordering can never flip)
    assert(mainCalls[0].t === mA && echoCalls[0].t === eB,
      'J: simulacrum — each body aims at its OWN nearest threat');
    // a creature touching the ECHO wounds the echo — the main's pool stands.
    // (The field is cleared each frame so the contact is deterministic.)
    for (const e of g8.enemies) e.dead = true;
    const h1 = makeEnemy('husk', p8.echo.x + 20, p8.echo.y, 1); g8.enemies.push(h1);
    const eHp = p8.echo.hp, mHp = p8.hp;
    g8.update(dt);
    assert(p8.echo.hp < eHp && p8.hp === mHp,
      `J: simulacrum — the hit lands on the body it touches (echo ${eHp}→${p8.echo.hp.toFixed(1)}, main ${mHp})`);
    // b59.139 (device: "the copy didn't seem to take contact damage from
    // the warden — it had the ward up the whole time"): the WARDEN's body
    // contact reaches the echo too (the pin above only ever used a mob),
    // and the SHARED Ward pops on an ECHO hit — the shield answers for
    // both bodies, it doesn't only break for the main. (Why the echo can
    // read "untouched" in a live fight: the Warden chases the MAIN, and
    // its two-body reach (54+54=108) is under the 112px offset — its
    // body can't touch both, so it usually lands on the main, whose hits
    // the shared ring — drawn around BOTH bodies — absorbs.)
    {
      const { g: gW } = makeGame(); gW.start();
      const pW = gW.player;
      pW.maxHp = 100; pW.hp = 100; pW.xpNext = 1e9;
      pW.stats.ward = 1; pW.wardT = 60; // the shield stays DOWN for the raw-contact half
      DEEP_CARDS.find((c) => c.id === 'simulacrum').apply(gW);
      gW.update(dt); // the echo glues in
      const wd = makeEnemy('warden', pW.echo.x, pW.echo.y, 1);
      wd.maxHp = 1e9; wd.hp = 1e9; wd.speed = 0;
      wd.state = 'chase'; wd.stateT = 1e9; // pinned: no verb rolls
      gW.enemies.push(wd);
      gW.update(dt);
      assert(pW.echo.hp < pW.echo.maxHp && pW.hp === pW.maxHp,
        `J: simulacrum/warden — the Warden's body contact wounds the ECHO it touches (${pW.echo.hp.toFixed(1)} vs ${pW.echo.maxHp}), the main stands`);
      // the same touch WITH the shield up: it pops for the echo's hit.
      wd.contactCd = 0;
      pW.echo.hp = pW.echo.maxHp; pW.echo.invuln = 0; pW.invuln = 0;
      pW.wardUp = true; pW.wardHitsLeft = 1;
      gW.update(dt);
      assert(pW.wardUp === false && pW.echo.hp === pW.echo.maxHp,
        'J: simulacrum/warden — the shared Ward POPS on an echo hit (it answers for both bodies, not just the main)');
    }
    // the main falls and the echo is promoted — it keeps its OWN pool.
    for (const e of g8.enemies) e.dead = true;
    p8.hp = 1; p8.invuln = 0;
    const h2 = makeEnemy('husk', p8.x + 10, p8.y, 1); g8.enemies.push(h2);
    const ex = p8.echo.x, eh = p8.echo.hp, em = p8.echo.maxHp;
    g8.update(dt);
    assert(p8.echo === null && g8.mode === 'playing', `J: simulacrum — the main falls, the run continues (mode ${g8.mode})`);
    assert(p8.x === ex && p8.hp === eh && p8.maxHp === em,
      `J: simulacrum — the survivor is promoted, keeping its own pool (${p8.hp}/${p8.maxHp})`);
    // the last body still ends the run.
    for (const e of g8.enemies) e.dead = true;
    p8.hp = 1; p8.invuln = 0;
    const h3 = makeEnemy('husk', p8.x + 10, p8.y, 1); g8.enemies.push(h3);
    g8.update(dt);
    assert(g8.mode === 'gameover', `J: simulacrum — the last body ends the run (mode ${g8.mode})`);
    // the echo can fall first — it's gone, the run continues as the main.
    const { g: g8b } = makeGame();
    g8b.start();
    const p8b = g8b.player;
    p8b.maxHp = 100; p8b.hp = 100; p8b.stats.presence = 0; p8b.stats.overload = 0; p8b.xpNext = 1e9;
    g8b.glow = 50; g8b.motes.length = 0; g8b.update(dt);
    DEEP_CARDS.find((c) => c.id === 'simulacrum').apply(g8b);
    p8b.echo.hp = 1; p8b.echo.invuln = 0;
    const h4 = makeEnemy('husk', p8b.echo.x + 20, p8b.echo.y, 1); g8b.enemies.push(h4);
    const mHpB = p8b.hp;
    g8b.update(dt);
    assert(p8b.echo === null && g8b.mode === 'playing' && p8b.hp === mHpB,
      `J: simulacrum — the echo falls first: it's gone, the main stands untouched (mode ${g8b.mode})`);
    // Trickster's Bargain reaches the second body too.
    const { g: g8c } = makeGame();
    g8c.start();
    const p8c = g8c.player;
    p8c.maxHp = 100; p8c.hp = 100; p8c.stats.presence = 0; p8c.stats.overload = 0; p8c.xpNext = 1e9;
    DEEP_CARDS.find((c) => c.id === 'simulacrum').apply(g8c);
    const ecMax = p8c.echo.maxHp;
    DEEP_CARDS.find((c) => c.id === 'bargain').apply(g8c);
    assert(p8c.maxHp === 25 && p8c.echo.maxHp === Math.ceil(ecMax / 2) && p8c.echo.maxHp === 25,
      `J: simulacrum — the bargain halves both pools (main ${p8c.maxHp}, echo ${p8c.echo.maxHp})`);
    // QA B4: picking at exactly 1 HP — the remainder is 0, the body is
    // not born (a body can't stand on 0); the pool still splits.
    const { g: g8d } = makeGame();
    g8d.start();
    const p8d = g8d.player;
    p8d.maxHp = 100; p8d.hp = 1; p8d.stats.presence = 0; p8d.stats.overload = 0; p8d.xpNext = 1e9;
    DEEP_CARDS.find((c) => c.id === 'simulacrum').apply(g8d);
    assert(p8d.maxHp === 50 && p8d.hp === 1 && p8d.echo && p8d.echo.hp === 0 && p8d.echo.alive === false,
      'J: simulacrum — a 1-HP pick births no body (the remainder is 0)');
    // b59.112 (device: "the copy is not treated as a full player: can't
    // enter the portal"): the gate is a PAIR door — either body walking in
    // takes the descent, and the gate swallows both (the pair straddles
    // the gate centre; the echo comes through).
    {
      const { g: g8e } = makeGame();
      g8e.start();
      const p8e = g8e.player;
      p8e.maxHp = 100; p8e.hp = 100; p8e.stats.presence = 0; p8e.stats.overload = 0; p8e.xpNext = 1e9;
      DEEP_CARDS.find((c) => c.id === 'simulacrum').apply(g8e);
      p8e.maxHp = 1e6; p8e.hp = 1e6; p8e.echo.maxHp = 1e6; p8e.echo.hp = 1e6;
      g8e.motes.length = 0; g8e.enemies.length = 0;
      const off = CFG.deep.simulacrum.offset;
      const dBefore = g8e.depth;
      const gx = 400, gy = p8e.y;
      p8e.x = gx - off / 2; p8e.y = gy;
      g8e.syncEcho();
      g8e.portals.push({ x: gx, y: gy, t: 0, theme: g8e.pickTheme(g8e.theme) });
      g8e.update(dt); // the main is at the gate centre: the pair descends
      assert(g8e.depth === dBefore + 1, `J: simulacrum — the pair descends through the gate (d${dBefore} → d${g8e.depth})`);
      assert(p8e.echo && p8e.echo.alive && p8e.echo.x === p8e.x + off && p8e.echo.y === p8e.y,
        'J: simulacrum — the echo comes through: re-glued beside the main in the new world');
      // the ECHO walking in also takes the pair — the copy is a full player.
      p8e.x = gx - off / 2 - (CFG.portal.r + 20); // the main stands well outside the disc
      p8e.y = gy;
      g8e.syncEcho(); // the echo (main + off) is back inside the disc
      g8e.portals.push({ x: gx, y: gy, t: 0, theme: g8e.pickTheme(g8e.theme) });
      g8e.update(dt);
      assert(g8e.depth === dBefore + 2, `J: simulacrum — the ECHO walking into the gate descends the pair too (d${g8e.depth})`);
    }
    // b59.33 (player): Afterstep — the ELEVENTH deep card. A dash leaves a
    // 1-second window to dash again (a free second phase). The cooldown runs
    // normally during the window (no penalty for skipping); chaining it
    // restarts the cooldown. One follow-up per dash — no infinite chain.
    const { g: g9 } = makeGame();
    g9.start();
    const p9 = g9.player;
    p9.maxHp = 1e6; p9.hp = 1e6; p9.stats.presence = 0; p9.stats.overload = 0; p9.xpNext = 1e9;
    g9.glow = 50; g9.motes.length = 0;
    DEEP_CARDS.find((c) => c.id === 'afterstep').apply(g9);
    assert(p9.stats.afterstep === 1, 'J: afterstep — the card is held');
    // A normal dash ARMS the follow-up window (it opens when the burst ends).
    p9.dashCd = 0; p9.dashActive = false;
    g9.input.dash = true; g9.update(dt); g9.input.dash = false;
    assert(p9.dashActive && p9.dashChainPending,
      `J: afterstep — a normal dash arms the window (pending=${p9.dashChainPending})`);
    assert(p9.dashCd > p9.stats.dashCdMax * 0.9, 'J: afterstep — the dash starts its normal cooldown');
    // The burst ends -> the window opens; the cooldown kept running (no freeze).
    for (let i = 0; i < 12 && p9.dashActive; i++) g9.update(dt);
    assert(!p9.dashActive && p9.dashChainT > 0,
      `J: afterstep — the window opens when the dash ends (${p9.dashChainT.toFixed(3)})`);
    assert(p9.dashCd < p9.stats.dashCdMax,
      `J: afterstep — the cooldown ran during the window, no penalty (${p9.dashCd.toFixed(3)})`);
    // A chain dash within the window: allowed even though the cooldown runs.
    g9.input.dash = true; g9.update(dt); g9.input.dash = false;
    assert(p9.dashActive, 'J: afterstep — the chain dash fires while the cooldown still runs');
    assert(p9.dashCd > p9.stats.dashCdMax * 0.9,
      `J: afterstep — chaining restarts the cooldown (${p9.dashCd.toFixed(3)})`);
    assert(p9.dashChainT === 0, 'J: afterstep — the chain consumes the window (no re-open)');
  }
  console.log('J deep offers | the Warden kills (5/10/15) — not the descent, not a non-gate kill, 13 cards (incl. the re-roll), 3+decline, owned leaves pool, simulacrum, afterstep, bargain gain-fold — all asserted');
}

// --- K: magnet lock (R38) — a pull that started is a pull that finishes ------
{
  const { g } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9; p.stats.presence = 0; p.stats.overload = 0;
  const dt = 1 / 60;
  const m = makeMote(p.x + CFG.xp.magnetBase - 20, p.y, 1, CFG.palette.mote); // well inside the magnet pull
  g.motes.push(m);
  for (let i = 0; i < 10; i++) g.update(dt);
  assert(m.locked === true, `K: the magnet caught the mote (locked=${m.locked})`);
  // Now flee far beyond the pull radius — a caught mote must not drop.
  p.x += 500;
  let frames = 0;
  while (!m.dead && frames++ < 15 * 60) g.update(dt);
  assert(m.dead, `K: a started pull always collects (frames ${frames})`);
  // A mote that was never caught stays un-locked until it enters the radius.
  const m2 = makeMote(p.x + 500, p.y, 1, CFG.palette.mote);
  g.motes.push(m2);
  for (let i = 0; i < 30; i++) g.update(dt);
  assert(m2.locked !== true, `K: distant motes are not prematurely locked`);
  checkState(g);
  console.log('K magnet lock | a started pull is a finished pull — asserted');
}

// --- L: portal act (R39; R57 forked) — the Warden's death opens the fork --
{
  const { g } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9; p.stats.presence = 0; p.stats.overload = 0; p.stats.damage = 1e6; // one-shot Warden
  const dt = 1 / 60;
  // Wait for the Warden (depth 1: it arrives at the 90s mark).
  while (!g.bossAlive() && g.depthTimer < CFG.depth.every + 1) g.update(dt);
  assert(g.bossAlive(), 'L: the Warden arrives at the 90s mark');
  g.damageEnemy(g.enemies.find((e) => e.boss), 1e9);
  assert(g.portals.length === 2, `L: the Warden's death opens TWO gates (${g.portals.length})`);
  // R59 (device): the gates flank the ARENA CENTER — the old player±260
  // placement pivoted both gates toward the room center when the player
  // stood near the rim, so they converged. Now: each in the room's middle
  // area, symmetric about the center, and a real walk away from the player.
  for (const pt of g.portals) {
    if (g.arena) {
      const cd = Math.hypot(pt.x - g.arena.x, pt.y - g.arena.y);
      assert(cd <= g.arena.r * 0.6, `L: each gate stands in the room's middle area (${cd.toFixed(0)}px from center vs r ${g.arena.r.toFixed(0)})`);
    }
    const pd = Math.hypot(pt.x - p.x, pt.y - p.y);
    assert(pd >= 140, `L: each gate is a walk away from the player (${pd.toFixed(0)}px)`);
  }
  // Two DISTINCT not-yet-visited worlds, flanking the room.
  const seen = new Set(g.worldPath);
  assert(g.portals[0].theme !== g.portals[1].theme, 'L: the two gates open onto different worlds');
  for (const pt of g.portals) assert(!seen.has(pt.theme), `L: each gate offers a not-yet-visited world (${pt.theme})`);
  const gap = Math.hypot(g.portals[0].x - g.portals[1].x, g.portals[0].y - g.portals[1].y);
  assert(gap >= CFG.portal.r * 2 + 60, `L: the two gates stand well apart (${gap.toFixed(0)}px)`);
  const [ptA] = g.portals;
  // Waiting room: the clock is frozen, nothing spawns.
  const t0 = g.depthTimer;
  for (let i = 0; i < 600; i++) g.update(dt); // 10s
  assert(Math.abs(g.depthTimer - t0) < 1e-9, `L: the depth clock is frozen while the gates stand (${g.depthTimer} vs ${t0})`);
  assert(g.enemies.length === 0, `L: nothing spawns in the waiting room (${g.enemies.length} enemies)`);
  // Unclaimed light follows you down: motes convert to XP on descent.
  g.motes.push(makeMote(ptA.x + 5, ptA.y, 3, CFG.palette.mote));
  const xp0 = p.xp;
  for (let i = 0; i < 60 && g.portals.length; i++) { p.x = ptA.x; p.y = ptA.y; g.update(dt); }
  assert(g.depth === 2 && g.portals.length === 0, `L: stepping in descends (depth=${g.depth})`);
  assert(g.theme === ptA.theme, `L: the CHOSEN gate decides the next world (got ${g.theme}, walked ${ptA.theme})`);
  assert(p.xp >= xp0 + 3, `L: unclaimed motes convert to XP on descent (xp ${xp0} -> ${p.xp})`);
  assert(g.depthTimer < 1, `L: the heartbeat restarts (depthTimer=${g.depthTimer})`);
  // The new world refills (quiet phase: a slow start, but it starts). QA
  // b59.31 flake: director refill is stochastic — poll up to 30s, not 10.
  for (let i = 0; i < 1800 && g.enemies.length === 0; i++) g.update(dt); // up to 30s
  assert(g.enemies.length > 0, `L: the new world refills (${g.enemies.length} enemies by +30s)`);
  // The 2nd Warden's death -> the fork again: every offered world still
  // avoids everything visited (the unvisited rule subsumes the old no-repeat
  // and no-A-B-A texture guards).
  while (!g.bossAlive() && g.depthTimer < CFG.depth.every + 1) g.update(dt);
  g.damageEnemy(g.enemies.find((e) => e.boss), 1e9);
  const seen2 = new Set(g.worldPath);
  assert(g.portals.length === 2, 'L: the 2nd Warden death reopens the fork');
  for (const pt of g.portals) assert(!seen2.has(pt.theme), `L: d3 offers still avoid visited worlds (${pt.theme})`);
  const [ptC] = g.portals;
  for (let i = 0; i < 60 && g.portals.length; i++) { p.x = ptC.x; p.y = ptC.y; g.update(dt); }
  assert(g.depth === 3 && g.theme !== 'neon', `L: no repeat / no A-B-A (d3=${g.theme}, d1=neon)`);
  // The player's edge case: 19 of the 20 worlds already on the route ->
  // exactly ONE gate, for the last unseen world.
  while (!g.bossAlive() && g.depthTimer < CFG.depth.every + 1) g.update(dt);
  assert(g.bossAlive(), 'L: the 3rd Warden arrives');
  const last = g.theme === 'mecha' ? 'candy' : 'mecha';
  g.worldPath = CFG.themes.active.filter((t) => t !== last); // 19 seen
  g.prevTheme = g.worldPath[g.worldPath.length - 1];
  g.damageEnemy(g.enemies.find((e) => e.boss), 1e9);
  assert(g.portals.length === 1, `L: with one unseen world left, exactly ONE gate opens (${g.portals.length})`);
  assert(g.portals[0].theme === last, `L: the lone gate opens onto the last unseen world (${g.portals[0].theme} vs ${last})`);
  for (let i = 0; i < 60 && g.portals.length; i++) { p.x = g.portals[0].x; p.y = g.portals[0].y; g.update(dt); }
  assert(g.depth === 4 && g.theme === last, `L: the last unseen world is reached (d4=${g.theme})`);
  // b59.103 (player: "the game should end after defeating all themes, not
  // keep going for ever"): all 20 worlds on the route — the Warden's death
  // opens the way OUT (the finale gate), not another world. (b59.116: a
  // Warden kill no longer queues the deep offer — it speaks only at the
  // descent gates 5/10/15 — so this pin is hermetic by construction.)
  while (!g.bossAlive() && g.depthTimer < CFG.depth.every + 1) g.update(dt);
  assert(g.bossAlive(), 'L: the 4th Warden arrives');
  g.worldPath = CFG.themes.active.slice(); // all 20 worlds seen
  g.prevTheme = g.worldPath[g.worldPath.length - 1];
  g.damageEnemy(g.enemies.find((e) => e.boss), 1e9);
  assert(g.portals.length === 1 && g.portals[0].theme === 'surface',
    `L: every world seen — the finale gate opens, the way OUT (${g.portals.length} gate(s))`);
  g.motes.push(makeMote(g.portals[0].x + 5, g.portals[0].y, 3, CFG.palette.mote));
  const xpF0 = p.xp;
  let surfaced = null;
  g.on('gameover', (s) => { surfaced = s; });
  // b59.170: walking the finale gate starts the SURFACE WALK (mode
  // 'surfacing') — the run ends only after the walk freezes and holds. Walk
  // into the gate (re-pin each frame; the entry takes a frame or two).
  let guardL0 = 0;
  while (g.mode !== 'surfacing' && g.portals.length && guardL0++ < 240) { p.x = g.portals[0].x; p.y = g.portals[0].y; g.update(dt); }
  assert(g.mode === 'surfacing', `L: the finale gate opens the SURFACE WALK, not the end screen (mode ${g.mode})`);
  let guardL = 0;
  while (g.mode === 'surfacing' && guardL++ < 1200) g.update(dt); // b59.174: the ceremony is 14s (840 frames) — the old 400 predated the white hold
  assert(g.mode === 'gameover', `L: the walk ends the run, after the surface walk (mode ${g.mode})`);
  assert(surfaced && surfaced.surfaced === true && surfaced.cause === 'surfaced', 'L: the end screen is a SURFACING, not a death');
  assert(surfaced && surfaced.path[surfaced.path.length - 1] === 'surface', 'L: the route ends on The Surface');
  assert(p.xp >= xpF0 + 3, 'L: unclaimed motes follow you OUT');
  assert(g.depth === 4, 'L: the depth holds — the surface is not a 5th world');
  checkState(g);
  console.log('L portal act | the fork: two labelled choices, the chosen gate decides, one gate at the end, the finale gate ends the run — all asserted');
}

// --- M: the arena rim (R41) — the Warden fight happens in a room ----------
// Player directive: an infinite plane lets a player kiting the Warden run
// forever, and the portal can be ignored by accident. A hard rim closes
// around the fight, stands through the waiting room, and ends at the descent.
{
  const { g } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9; p.stats.presence = 0; p.stats.overload = 0; p.stats.damage = 1e6;
  const dt = 1 / 60;
  assert(!g.arena, 'M: no arena before the Warden arrives');
  const w = makeEnemy('warden', p.x + 300, p.y, 1);
  g.enemies.push(w);
  g.update(dt);
  assert(g.arena, 'M: the Warden\'s arrival closes the arena');
  // b59.28 (player device call): the Warden's stage runs bossMul × wide —
  // the fight's moves need room, and the room is the fight's.
  const expR = Math.hypot(1280, 720) / 2 * CFG.arena.scale * CFG.arena.bossMul; // setCamera(1280,720), vs=1
  assert(Math.abs(g.arena.r - expR) < 1, `M: the arena is sized from the view × bossMul (${g.arena.r.toFixed(0)} vs ${expR.toFixed(0)})`);
  // The rim is a hard wall: teleport well past it, one frame brings you back.
  p.vx = 0; p.vy = 0;
  p.x = g.arena.x + g.arena.r + 300; p.y = g.arena.y;
  g.update(dt);
  const dOut = Math.hypot(p.x - g.arena.x, p.y - g.arena.y);
  assert(dOut <= g.arena.r - p.radius + 0.5, `M: the rim clamps the player (${dOut.toFixed(0)} <= ${(g.arena.r - p.radius).toFixed(0)})`);
  // The gate opens INSIDE the rim (a gate beyond it would be unreachable —
  // the player is clamped). Deterministic: the spawn has a guaranteed
  // fallback, so this can never be a RNG flake.
  g.damageEnemy(w, 1e9);
  assert(g.portals.length >= 1, 'M: the Warden\'s death opens the gates (arena still standing)');
  // R57: the player is pinned to the rim here, so a gate's side can fall
  // outside and pivot toward the center — both gates must still land
  // inside the rim (the +60 covers the collision push-apart).
  for (const pt of g.portals) {
    const pdIn = Math.hypot(pt.x - g.arena.x, pt.y - g.arena.y);
    assert(pdIn <= g.arena.r - 40 + 60, `M: each gate opens inside the rim (${pdIn.toFixed(0)} <= ${(g.arena.r - 40).toFixed(0)})`);
  }
  // The waiting room keeps the walls up...
  for (let i = 0; i < 120; i++) g.update(dt);
  assert(g.arena, 'M: the walls stay up in the waiting room');
  // ...until the descent, which ends the room.
  for (let i = 0; i < 60 && g.portals.length; i++) { p.x = g.portals[0].x; p.y = g.portals[0].y; g.update(dt); }
  assert(g.arena === null, 'M: walking through a gate ends the arena');
  checkState(g);
  console.log('M arena rim  | Warden closes the room, the rim clamps, the gate opens inside — all asserted');
}

// --- N: the art tables (R41) — every active world ships a complete environment ---
// The visual pass is driven by data tables (config env + render skins). A
// missing key doesn't crash — it silently renders a half-dressed world
// (QA R40: the beats were silently dead on every world). Gate the tables.
{
  const TILES = new Set(['fracA', 'fracB', 'emberField', 'emberCrack', 'frostFern', 'iceLattice', 'geode', 'farLights', 'strata', 'paper', 'inkBlots',
    // R42 solid-object bakes (candy/starlight/circuit)
    'gumdrops', 'candyFudge', 'sprinkles', 'starField', 'constellations', 'nebula', 'traces', 'chipGlow', 'chipAnchors',
    // R43 solid-object bakes (ocean/garden/myth/pantry)
    'godRays', 'seaFloor', 'coral', 'meadow', 'dirtPath', 'flowers', 'marble', 'greekeye', 'columns', 'tablecloth', 'crumbs', 'utensils',
    // R44 bakes (numbers/desert/microbe/space; starField is b42's,
    // starFieldDeep = space's 700px field renamed in R46 (QA b45 fold:
    // the double definition made starlight run space's bake))
    'chalkDust', 'equations', 'chalkSmears', 'duneRipples', 'sandCracks', 'cacti', 'agarBase', 'agarRings', 'colonies', 'nebulaHaze', 'farPlanet', 'starFieldDeep',
    // b45 bakes (storm/swamp/crystal/mecha — the 20-world goal)
    'stormMottle', 'cumulus', 'puddles', 'mudBlobs', 'lilyPads', 'glowPool',
    'facetMottle', 'crystalVeins', 'geodeDots', 'plateGrid', 'pipes', 'oilStains']);
  const DETAILS = new Set(['seam', 'crack', 'pillar', 'farlight', 'inkline']);
  // detail types that COUNT ticks around the rim (n = TAU·R / detailGap):
  // a 0 there is a divide-by-zero → n = Infinity → an infinite draw loop.
  const GAP_DETAILS = new Set(['seam', 'crack', 'pillar']);
  const hex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const num = (v) => Number.isFinite(v);
  const checkWall = (w, name) => {
    assert(w, `N: ${name} has a wall table`);
    if (!w) return;
    assert(Array.isArray(w.band) && w.band.length === 3 && num(w.bandW) && w.bandW > 0, `N: ${name} wall band`);
    assert(hex(w.rim) && num(w.rimA) && num(w.rimW) && (w.rimSide === 'inner' || w.rimSide === 'outer'), `N: ${name} wall rim`);
    assert(DETAILS.has(w.detail) && hex(w.detailRgb) && num(w.detailA) && num(w.detailW), `N: ${name} wall detail (${w.detail})`);
    if (GAP_DETAILS.has(w.detail)) assert(num(w.detailGap) && w.detailGap > 0, `N: ${name} wall detailGap > 0 (the tick count divides by it)`);
    assert(hex(w.pulse) && num(w.pulseA), `N: ${name} wall pulse`);
  };
  const checkEnv = (env, name) => {
    assert(env, `N: ${name} has an environment table`);
    if (!env) return;
    assert(Array.isArray(env.ground) && env.ground.length >= 2, `N: ${name} has >=2 ground layers`);
    for (const L of env.ground || []) {
      assert(TILES.has(L.tile), `N: ${name} ground tile "${L.tile}" is in the bake set`);
      // The bake owns the color (baked into the tile canvas); the table is
      // layout only — a stray rgb here would be dead config (QA R41).
      assert(!('rgb' in L), `N: ${name} ground "${L.tile}" has a dead rgb (the bake owns color)`);
      assert(num(L.alpha) && L.alpha > 0 && num(L.s) && L.s > 0 && num(L.z) && Array.isArray(L.drift) && L.drift.length === 2, `N: ${name} ground "${L.tile}" fields`);
    }
    assert(env.dust && hex(env.dust.color) && num(env.dust.alpha), `N: ${name} dust`);
    checkWall(env.wall, name);
  };
  const checkSkin = (s, name) => {
    assert(s, `N: ${name} has a skin`);
    if (!s) return;
    for (const k of ['body', 'core', 'heart', 'head']) assert(hex(s.player?.[k]), `N: ${name} player.${k}`);
    for (const k of ['mote', 'dart', 'husk', 'spitter']) assert(hex(s.enemy?.[k]), `N: ${name} enemy.${k}`);
    for (const k of ['spore', 'ring', 'void']) assert(hex(s.warden?.[k]), `N: ${name} warden.${k}`);
    assert(hex(s.proj) && hex(s.mote), `N: ${name} proj + mote colors`);
    // (R48: the per-skin dim recede palettes are gone with the dim state.)
    assert(s.relight && hex(s.relight.color) && s.relight.haloMul > 1 && s.relight.coreMul > 1 && s.relight.ring === true, `N: ${name} relight table`);
    assert(typeof s.shape === 'object' && s.shape !== null, `N: ${name} shape table`);
  };
  // neon: the reference cave — env from neonEnv, skin from NEON_SKIN (no
  // player/enemy tables on purpose: it keeps the shipped CFG.palette look).
  checkEnv(CFG.themes.neonEnv, 'neon');
  assert(NEON_SKIN && hex(NEON_SKIN.mote), 'N: neon pickup color');
  assert(NEON_SKIN.relight && NEON_SKIN.relight.ring === true, 'N: neon relight table');
  assert(NEON_SKIN.shape !== undefined, 'N: neon shape table ({} = shipped geometry)');
  // QA b43 MINOR 2(a): object-name RESOLUTION. A typo in shape.*.object renders
  // NOTHING (silent — the canvas just skips an unknown case). Gate every name
  // against the real draw cases so the silent-orphan class can't ship.
  const SWARM_OBJ = new Set(['gummy', 'candyArrow', 'lollipop', 'wrap', 'star5', 'starDart', 'moon', 'cometSpit', 'chipS', 'via', 'chip', 'cap', 'sardine', 'sardineDart', 'jelly', 'puffer', 'aphid', 'mite', 'worm', 'beetle', 'shadow', 'harpy', 'golem', 'trident', 'crumb', 'sugar', 'cookie', 'pepper',
    // R44 (numbers/desert/microbe/space)
    'digit', 'digitDart', 'piSym', 'percentSym', 'pepperBeetle', 'desertAnt', 'tickBug', 'thornBug',
    'bacillus', 'rodDart', 'coccus', 'vibrio', 'asteroid', 'asteroidDart', 'boulder', 'meteor',
    // b45 (storm/swamp/crystal/mecha)
    'raindrop', 'rainStreak', 'rainBlob', 'cloudSpit', 'midge', 'mosquito', 'gnat', 'sporeMoth',
    // b49 (storm husk: the 3rd rain-drop → a faceted hailstone)
    'hail',
    'prism', 'shardDart', 'geodeChunk', 'crystalSpit', 'boltNut', 'screw', 'gearChunk', 'weldSpit',
    // b46 (inkwell v2 — paper and ink)
    'inkDrop', 'inkFling', 'inkPuddle', 'nibSpit']);
  const WARDEN_OBJ = new Set(['candyStriped', 'pulsar', 'cpu', 'shark', 'hornet', 'gorgon', 'spoon',
    // R44
    'infinity', 'scorpion', 'phage', 'redGiant', // b59.24: virus → phage (the violet T4, Garden↔Microbe rhyme)
    // b44 rep pass (object Wardens in glow worlds)
    'leviathan', 'glacier',
    // b45 (the 20-world goal)
    'thunderbird', 'heron', 'gemCore', 'pillarMachine',
    // b46 (inkwell v2 nib + neon's ring — the two Warden sun-skins retired)
    'nib', 'neonRing']);
  // b59.24 (QA N2): the set above is a promise, not a proof. A name added to
  // both the config AND this set but never given a draw case would pass the
  // membership check and render NOTHING (the R40 silent-orphan class). So the
  // gate parses the LIVE draw cases out of drawObjectWarden in render.js and
  // asserts the set matches them EXACTLY, both directions: a set name with no
  // case is a silent orphan; a live case missing from the set is a renamed
  // case the membership gate would reject.
  {
    // b59.102 (QA): normalize CRLF — git's line-ending handling makes the
    // working copy CRLF on some machines, and the '  }' body-close match
    // below is line-ending blind without this (the scan broke on a clean
    // tree after a stash restore).
    const rs = readFileSync(new URL('../js/render.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const rl = rs.split('\n');
    const start = rl.findIndex((l) => l.includes('drawObjectWarden(x, y, S, r, color, skW'));
    let end = -1;
    for (let i = start + 1; i < rl.length; i++) { if (rl[i] === '  }') { end = i; break; } } // method close (bodies are 4-space+)
    assert(start >= 0 && end > start, 'N: drawObjectWarden body located in render.js');
    const live = new Set([...rl.slice(start, end).join('\n').matchAll(/obj === '([^']+)'/g)].map((m) => m[1]));
    assert(live.size >= 19, `N: found ${live.size} live Warden draw cases (expected >= 19 — the extraction broke)`);
    for (const n of WARDEN_OBJ) assert(live.has(n), `N: WARDEN_OBJ "${n}" has no live draw case (a config using it would render nothing)`);
    for (const n of live) assert(WARDEN_OBJ.has(n), `N: live draw case "${n}" is missing from WARDEN_OBJ (stale set — a config using it would fail the membership gate)`);
  }
  const PICKUP_OBJ = new Set(['wrapCandy', 'starPick', 'padPick', 'pearl', 'berry', 'coin', 'sugarCube',
    // R44
    'chalkStick', 'cactusFruit', 'nutrientDrop', 'cometShard',
    // b45
    'stormDrop', 'glowMushroom', 'gemSliver', 'oilDrop']);
  const PORTAL_OBJ = new Set(['candyGate', 'starGate', 'socketGate', 'currentGate', 'flowerGate', 'columnGate', 'plateGate',
    // R44
    'tombGate', 'cactusGate', 'colonyGate', 'ringGate',
    // b45
    'stormEye', 'lilyGate', 'geodeGate', 'gearGate',
    // b46 (inkwell v2)
    'inkGate']);
  const SEG_SHAPE = new Set(['diamond', 'gummy', 'star', 'square', 'fish', 'ladybug', 'hero', 'ant',
    // R44
    'sigma', 'lizard', 'ciliate', 'moon',
    // b45
    'wisp', 'firefly', 'shard', 'gearbot',
    // b46 (inkwell v2)
    'inkworm',
    // b49 (the shapeless weakest tier got a form: abyss's angler, ember's spark)
    'angler', 'spark',
    // R59.16 (frost's splinter: the AC fold that killed the last Frost↔Starlight rhyme)
    'splinter']);
  // b51 (the world's form on YOUR shot: shape.proj.form → a real draw case)
  const PROJ_FORM = new Set(['inkShot', 'gummyShot', 'starShot', 'packetShot', 'pearlShot', 'seedShot',
    'arrowShot', 'cubeShot', 'chalkShot', 'stoneShot', 'cellShot', 'shardShot',
    'boltShot', 'sparkShot', 'sliverShot', 'rivetShot', 'splinterShot']);
  const checkShapeNames = (s, name) => {
    if (!s || !s.shape) return;
    for (const k of ['mote', 'dart', 'husk', 'spitter']) {
      const o = s.shape[k] && s.shape[k].object;
      if (o !== undefined) assert(SWARM_OBJ.has(o), `N: ${name} swarm ${k}.object "${o}" is a real draw case`);
    }
    const wo = s.shape.warden && s.shape.warden.object;
    if (wo !== undefined) assert(WARDEN_OBJ.has(wo), `N: ${name} warden.object "${wo}" is a real draw case`);
    const po = s.shape.pickup && s.shape.pickup.object;
    if (po !== undefined) assert(PICKUP_OBJ.has(po), `N: ${name} pickup.object "${po}" is a real draw case`);
    const to = s.shape.portal && s.shape.portal.object;
    if (to !== undefined) assert(PORTAL_OBJ.has(to), `N: ${name} portal.object "${to}" is a real draw case`);
    const pf = s.shape.proj && s.shape.proj.form;
    if (pf !== undefined) assert(PROJ_FORM.has(pf), `N: ${name} proj.form "${pf}" is a real draw case`);
    const sg = s.shape.player && s.shape.player.segShape;
    if (sg !== undefined) assert(SEG_SHAPE.has(sg), `N: ${name} player.segShape "${sg}" is a real draw branch`);
  };
  for (const w of CFG.themes.active) {
    if (w === 'neon') continue;
    const tw = CFG.themes.worlds[w];
    assert(tw && hex(tw.bg0) && hex(tw.bg1) && hex(tw.vign) && num(tw.hue), `N: ${w} base pair + hue + vignette`);
    // R43: the first tune: consumer. A tune block rescales the sim
    // (density × spawn, radius/hp × scale, speed ÷ scale) — gate the range
    // so a tune can't quietly become a different game (a 5× scale would be).
    if (tw.tune) {
      assert(num(tw.tune.spawn) && tw.tune.spawn >= 0.5 && tw.tune.spawn <= 1.5, `N: ${w} tune.spawn in [0.5, 1.5]`);
      assert(num(tw.tune.scale) && tw.tune.scale >= 0.7 && tw.tune.scale <= 1.6, `N: ${w} tune.scale in [0.7, 1.6]`);
    }
    checkEnv(tw, w);
    checkSkin(SKINS[w], w);
    checkShapeNames(SKINS[w], w);
    // b59.36 (player, device, candy playtest): candy's floating-lollipop
    // beat is GONE — its identity now lives in the floor itself (gumdrops +
    // the sprinkles whisper), like neon's fractal drift. Beatless worlds
    // skip the beat gate; everything else still asserts.
    if (w !== 'candy')
      assert(BEATS[w] && typeof BEATS[w].make === 'function' && BEATS[w].n > 0 && hex(BEATS[w].color), `N: ${w} has a signature beat`);
  }
  // QA b43 MINOR 2(b): BEATS.make() FINITENESS. R40 BLOCKER: a seed that
  // forgot a key (e.g. `vy`) returns NaN → the beat is silently invisible on
  // that world. Call every make() with a deterministic rand and assert no
  // NaN/Infinity in any numeric field — the gate now owns this bug class.
  // b44 QA fold: 200 samples per world, not 1 — a branching maker (the
  // starlight comet, b45's storm `bolt:1` seeds) only exercises some
  // branches, and a one-shot sample can miss the rare branch entirely.
  {
    let seed = 1;
    const rDet = (a, b) => { seed = (seed * 1664525 + 1013904223) % 4294967296; return a + (seed / 4294967296) * (b - a); };
    for (const [w, b] of Object.entries(BEATS)) {
      for (let i = 0; i < 200; i++) {
        const p = b.make(rDet);
        assert(p && typeof p === 'object', `N: BEATS.${w}.make() returns an object`);
        for (const k of Object.keys(p)) {
          if (typeof p[k] === 'number') assert(Number.isFinite(p[k]), `N: BEATS.${w}.make() ${k} is finite (R40 NaN class)`);
        }
        assert(Number.isFinite(p.vx) && Number.isFinite(p.vy), `N: BEATS.${w}.make() defines finite vx + vy`);
      }
    }
  }
  // THE DESCENT + the room: the two new universal visuals are fully param'd.
  const V = CFG.portal.visual;
  assert(V && hex(V.color) && hex(V.halo) && num(V.grow) && V.grow > 0 && num(V.discA) && num(V.haloA) && V.edge && num(V.edge.m), 'N: CFG.portal.visual');
  const AW = CFG.arena.wall;
  assert(AW && num(AW.riseIn) && AW.riseIn > 0 && num(AW.sealFlash) && num(AW.pulseSpeed) && num(AW.pulseWidth), 'N: CFG.arena.wall');
  // The game-over path line: every active world has a place-noun name
  // ("the Frost Hollow", not "the Frost" — FE R40 condition c). A world
  // added to `active` without a name lands here, not on a player's tombstone.
  // b59.30: the one place-name table (CFG.themes.names, via placeName) —
  // the portal signs, the depth toast, and the route line all read it, so
  // every world must name itself there.
  for (const w of CFG.themes.active) {
    assert(typeof CFG.themes.names[w] === 'string' && CFG.themes.names[w].length > 0, `N: ${w} has a place-noun name (CFG.themes.names)`);
    assert(placeName(w) === CFG.themes.names[w], `N: ${w} — placeName delegates to the ONE table (no second name table may exist)`);
  }
  // R59.4 (device): "the enemies in undergrowth/bog are too small — you need
  // a global design-rule test to make sure enemies aren't too small, should
  // take into account their scale factor but also the actual size of the
  // enemy components." Refinement, same session: "in general the smallest
  // enemies should be no smaller than HALF THE PLAYER SIZE." So the floor is
  // RELATIONAL, not a constant: CFG.player.radius / 2 — if the player body
  // ever grows (the R47-style call), the enemy floor rises with it.
  // The gate: every non-boss creature's logical radius × the world's tune
  // scale (applyWorldTune multiplies radius by scale) must be >= the floor.
  // The logical radius is the core of every enemy's drawn components: parts
  // (wings, spikes, antennae, halos) only ever extend OUTWARD from it, so the
  // core floor floors the whole body. (This gate is what caught the dart
  // (r9) at the 0.70 microbe scale: 9 × 0.70 = 6.3px < 7 — pollen, not an
  // enemy. The dart's base moved 9 → 12: 12 × 0.70 = 8.4 >= 7.)
  const SIZE_FLOOR = CFG.player.radius / 2;
  for (const w of CFG.themes.active) {
    const tw = CFG.themes.worlds[w]; // the director reads tune from worlds[theme] (neon has none → scale 1)
    const sc = (tw && tw.tune && tw.tune.scale) || 1;
    for (const [k, c] of Object.entries(CFG.creatures)) {
      if (c.boss) continue; // the Warden is its own body class (r40 × depth growth)
      assert(c.radius * sc >= SIZE_FLOOR,
        `N: ${w} × ${k} — no enemy smaller than ${SIZE_FLOOR}px radius (got ${(c.radius * sc).toFixed(1)} = ${c.radius}r × ${sc} scale)`);
    }
  }
  // R59.5 (device): "just considering radius doesn't necessarily solve the
  // problem — the reason the small flying enemy is hard to see in bog is
  // because its body is basically a few thin lines. Together they will have
  // a decent radius but still effectively take up very few pixels." The
  // INK FLOOR: a bounding-box floor can't catch a body of 2px strokes. Every
  // OBJECT-material dart (the smallest, fastest enemy class) must declare
  // `mass` — the half-width of the guaranteed FILLED body capsule
  // drawObjectSwarm draws under its signature detail — and the capsule's
  // body width, in pixels at that world's scale, must be at least HALF THE
  // PLAYER'S RADIUS: the dart's ink, not just its box, has to be a real
  // body. (Glow-material darts are filled discs by construction: exempt.)
  for (const w of CFG.themes.active) {
    const skin = (w === 'neon') ? NEON_SKIN : SKINS[w];
    const dshape = (skin && skin.shape && skin.shape.dart) || {};
    if (!dshape.object) continue;
    assert(Number.isFinite(dshape.mass), `N: ${w} dart ('${dshape.object}') declares a body mass (the ink floor)`);
    assert(dshape.mass >= 0.45 && dshape.mass <= 1, `N: ${w} dart mass in [0.45, 1] (a line is not a body)`);
    const sc = (CFG.themes.worlds[w] && CFG.themes.worlds[w].tune && CFG.themes.worlds[w].tune.scale) || 1;
    const bodyW = 2 * dshape.mass * CFG.creatures.dart.radius * sc;
    assert(bodyW >= CFG.player.radius / 2,
      `N: ${w} dart body width ${bodyW.toFixed(1)}px >= half the player radius (${CFG.player.radius / 2}px) — ink, not just a bounding box`);
  }
  // --- N.2: the PERCEIVED size floors (R59.21, device: "I compare it to my
  // player (full body) and the enemy is a tiny dot — <5% of the body"). The
  // gates above measure the HITBOX; this one measures what the player SEES.
  // test/size-probe.mjs runs the REAL draw code (drawPlayer / drawEnemy, the
  // world's own skin) against a bbox-recording canvas and takes the MINIMUM
  // extent over a 128-phase sweep of each body's wobble clock (a full 2π
  // covers every sin-based wobble in the file — pulses, tumbles, wing flaps,
  // ink twinkles), so a floor holds at its TRUE worst phase (R59.21 QA
  // MAJOR: sparse phase samples missed the true minima in 5 of 20 worlds).
  // The Warden is measured at the world's tune scale — spawnWarden applies
  // applyWorldTune, so the boss IS scaled (the old sc=1 assumption
  // false-passed the desert at 1.455×). d = sqrt(bbox w × h): overall body
  // size (the side of the equal-area square — a long thin fish measures as
  // what it reads as).
  //   floor 1 — the smallest basic enemy is at least HALF THE PLAYER SIZE
  //             (R59.4, now measured on the drawn body, per world, against
  //             that world's own player shape: the floor rises with a big
  //             protagonist like the lizard or the fish, not a constant).
  //   floor 2 — the WARDEN is always at least 1.5× THE PLAYER SIZE
  //             (R59.21 directive: the boss is the biggest thing in the
  //             room, in every world, at its archetype-0 body).
  {
    const rows = measureAll();
    assert(rows.length === CFG.themes.active.length, `N.2: the probe covers every active world (${rows.length})`);
    for (const r of rows) {
      for (const k of ['mote', 'dart', 'husk', 'spitter', 'warden']) {
        assert(r[k] && r[k].d > 0 && r[k].girth > 0, `N.2: ${r.world} ${k} has a drawn body (probe sanity)`);
      }
      assert(r.player.d > 0, `N.2: ${r.world} player has a drawn body (probe sanity)`);
      const minE = ['mote', 'dart', 'husk', 'spitter'].map((k) => r[k]).reduce((a, b) => (b.d < a.d ? b : a));
      assert(minE.d >= 0.5 * r.player.d,
        `N.2: ${r.world} — smallest enemy (perceived d ${minE.d.toFixed(1)}) >= half the player (d ${r.player.d.toFixed(1)}, floor ${(0.5 * r.player.d).toFixed(1)})`);
      assert(r.warden.d >= 1.5 * r.player.d,
        `N.2: ${r.world} — the Warden (perceived d ${r.warden.d.toFixed(1)}) >= 1.5x the player (d ${r.player.d.toFixed(1)}, floor ${(1.5 * r.player.d).toFixed(1)})`);
    }
    // N.2b: b59.28 SCALE-INVARIANCE GUARD — the floors above are measured at
    // PC scale; the b57 phone head-floor (draw-only, S-dependent) let them
    // pass here while the circuit's Warden measured 1.39× on device. Draw
    // sizes must scale exactly with screen scale (the global player
    // drawScale is screen-independent), so the ratios must be stable at
    // phone scale too — if the floors hold at S=1 they hold at S=1/3.
    for (const f of scaleInvarianceGuard(rows)) assert(false, `N.2b: ${f}`);
  }
  console.log(`N art tables | ${CFG.themes.active.length} worlds × env+skin+beat complete, portal + wall params, enemy-size floor (hitbox + perceived, N.2) — all asserted`);
}

// Case O — the parallax reference (R54 PLAYER DIRECTIVE, device: "there
// should always be a close parallax layer to give the players movement a
// reference to compare to… add a check for it and test all current and
// future themes"), now the SOLID FLOOR contract (b59.22 player directive:
// the parallax solid-floor rework — R59.14's "the thing the player is
// actually standing on" taken to its end). The close reference is no
// longer a generic dust layer (NEAR_DUST + the env `near:` key are
// deleted) — it is the GROUND ITSELF: the whole ground stack of every
// world sits at exactly z = 1.0 (world speed). The player stands on the
// floor, so the floor moves 1:1 with the world; that is the true
// reference the eye measures its own speed against (R59.8's "a background
// layer with z=1" — the ground is that background layer, in every theme,
// whole stack, not just the topmost). The FAR band is BG_MOTES
// (z 0.15-0.5, soft, env.dust) — near only reads against far. R59.7's
// ceiling still holds: 1.0 is the ceiling AND the floor's place.
{
  for (const w of CFG.themes.active) {
    const tw = (w === 'neon') ? CFG.themes.neonEnv : CFG.themes.worlds[w];
    assert(tw && Array.isArray(tw.ground) && tw.ground.length > 0,
      `O: ${w} declares a ground stack`);
    // b59.22 -> b59.29: the 1:1 reference is the load-bearing rule. b59.22
    // locked the WHOLE stack at z = 1.0; b59.29 (player device call, neon:
    // "make the 2nd fractal layer further away in parallax") generalizes it
    // to the two invariants the device calls actually require: at least ONE
    // ground layer at exactly z = 1.0 (R59.8 — the solid 1:1 floor the eye
    // measures its own speed against) and NO ground layer faster than the
    // world (R59.7 — parallax only slows; the far fractal layers sit in
    // (0, 1.0)). A far ground layer must also be clean parallax: camera-
    // driven only (drift gated below), never a streaking wall.
    assert(tw.ground.some((L) => Number.isFinite(L.z) && L.z === 1.0),
      `O: ${w} has a ground layer at exactly z === 1.0 — the solid 1:1 floor (the close reference the player's eye measures against)`);
    for (const L of tw.ground) assert(Number.isFinite(L.z) && L.z > 0 && L.z <= 1.0,
      `O: ${w} ground layer '${L.tile}' z ${L.z} in (0, 1.0] — parallax slows layers, never speeds them up (R59.7)`);
    // b59.22 (QA NOTE N2): the floor must stay a STABLE 1:1 reference — the
    // ambient drift is texture, not travel. |drift| is gated so a layer
    // can't pass as "the floor" while streaking off at 1:1 + 1000 px/s.
    // Current max in the file: 5.94 px/s (neon fracA); 10 leaves room.
    for (const L of tw.ground) assert(Array.isArray(L.drift) && Math.abs(L.drift[0]) <= 10 && Math.abs(L.drift[1]) <= 10,
      `O: ${w} ground layer '${L.tile}' drift stays ambient (|drift| <= 10 px/s): a streaking floor is not a 1:1 reference`);
    // A far band must exist to compare against: the soft dust + env.dust.
    assert(tw.dust && Number.isFinite(tw.dust.alpha) && tw.dust.alpha > 0,
      `O: ${w} declares a far band (env.dust for BG_MOTES) — near only reads against far`);
    // The generic near dust is gone: the floor replaced it. Guard against
    // re-adding a env.near key without going through the committee.
    assert(!('near' in tw),
      `O: ${w} — no env.near key (b59.22: the solid floor is the close reference, the generic near dust is retired)`);
  }
  console.log(`O parallax ref | ${CFG.themes.active.length} worlds × solid 1:1 floor (the close reference) + far dust band — all asserted`);
}

// Case T — the parallax DEPTH RULE (R59.4 device: "with parallax you would
// expect the slow moving further away things to be more faded or blurry and
// the nearby fast moving things to be more in focus. This design rule should
// be tested in all cases."), now the SOLID FLOOR contract (b59.22).
// The contract per world — TWO ordered layers, ALL at or below world speed:
//   far dust (BG_MOTES, z 0.15-0.5, soft + faded) < the GROUND (z = 1.0, the solid 1:1 floor)
// and the monotone properties along that order:
//   fade:    the far dust stays in its fade budget (<= 0.10) — its job is
//            depth, not decoration (the floor is a SOLID tile bake, always
//            the sharpest thing on screen — the focus half of R59.4 now
//            holds by construction: the near layer is opaque ground, the
//            far layer a soft glow)
//   CEILING: R59.7 (device): "no parallax may move faster than the player
//            relative to enemies — parallax should only SLOW layers, never
//            increase." z=1.0 is world speed. NO parallax family may exceed
//            it: ground layers and BG_MOTES all gated z <= 1.0.
//   REFERENCE: R59.8 (device): "always make sure there is at least 1
//            background layer with z=1 so the player can get a true
//            reference from that". b59.22's whole-stack reading: the GROUND
//            STACK (every layer, not just the topmost — the layers lock
//            into one solid plane the player stands on) sits at EXACTLY
//            1.0 in every theme.
{
  for (const w of CFG.themes.active) {
    const tw = (w === 'neon') ? CFG.themes.neonEnv : CFG.themes.worlds[w];
    assert(tw && tw.dust, `T: ${w} declares the far dust band (env.dust)`);
    assert(tw.dust.alpha <= 0.10,
      `T: ${w} — the far dust stays faded (alpha ${tw.dust.alpha} <= 0.10): fade is the far layer's job`);
    // b59.29: generalized with Case O — the depth order is now
    //   far dust (z 0.15-0.5) <= far ground layers (z in (0, 1.0)) < the 1:1 floor (z = 1.0, always present)
    // and nothing ever exceeds world speed. The far = faded rule still holds
    // for the dust band; a far GROUND layer (neon's fracB) is a solid tile
    // bake and keeps its own alpha — it is depth, not fade.
    assert(tw.ground.some((L) => Number.isFinite(L.z) && L.z === 1.0),
      `T: ${w} — at least one ground layer at exactly z === 1.0 (R59.8: the true 1:1 reference the player gets from the background)`);
    for (const L of tw.ground) assert(Number.isFinite(L.z) && L.z > 0 && L.z <= 1.0,
      `T: ${w} — ground layer '${L.tile}' (z ${L.z}) in (0, 1.0]: the floor is the close reference, far ground layers slow down, and nothing moves faster than the world (R59.7)`);
  }
  // R59.7 (device): the global speed ceiling — parallax SLOWS layers, never
  // speeds them up. z=1.0 is the speed the player moves relative to the
  // enemies (world speed); no parallax family may exceed it.
  for (const m of BG_MOTES) assert(Number.isFinite(m.z) && m.z <= 1.0 && m.z > 0,
    `T: BG_MOTE z ${m.z} in (0, 1.0] — the far band stays far, and parallax never moves a layer faster than the world`);
  console.log(`T parallax rule | ${CFG.themes.active.length} worlds × depth contract (far = faded+soft, floor = solid 1:1, nothing faster than the world) — all asserted`);
}

// Case U — COLOUR LEGIBILITY (b59.30, player device: "still sometimes the
// player or enemy colour too hard to see against the background, or the
// enemy colour too similar to the motes or player projectile colour").
// The analytical guard: for every world, pairwise CIE76 ΔE (Lab) between
// the OBJECT TYPES that must stay tellable apart at a glance —
//   player vs background, Warden vs background, and every enemy kind vs
//   background / player / projectile / pickup.
// Enemy-vs-enemy is NOT checked (player: several enemies of similar colour
// is fine) — only DIFFERENT object types. The floors sit above "just
// perceptible" (ΔE~10) because colour is the first filter at phone scale,
// before motion and shape get a vote.
{
  const hex2rgb = (h) => { const s = h.replace('#', ''); return [0, 1, 2].map((i) => parseInt(s.slice(i * 2, i * 2 + 2), 16)); };
  const srgb2lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const lab = (h) => {
    const [r, g, b] = hex2rgb(h).map(srgb2lin);
    let x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
    let y = r * 0.2126 + g * 0.7152 + b * 0.0722;
    let z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    x = f(x); y = f(y); z = f(z);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  };
  const dE = (a, b) => { const A = lab(a), B = lab(b); return Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]); };
  const FLOOR = { playerVsBg: 25, wardenVsBg: 18, enemyVsBg: 12, enemyVsPlayer: 10, enemyVsProj: 10, enemyVsPickup: 10 };
  // Documented exemption: INKWELL is ink-on-paper — a deliberate
  // shape-carried world (render.js: "the cast differentiates by SHAPE, not
  // colour — the paper is the backdrop"). Its enemy-vs-player /
  // enemy-vs-proj / warden-vs-bg pairs are close by design: the player
  // wears the world's only warm gold bloom, the Warden is the un-inked nib
  // (paper-coloured fill) whose silhouette rides a dark ring, and the shot
  // carries the player's gold glint (b59.30).
  const EXEMPT = { inkwell: ['enemyVsPlayer', 'enemyVsProj', 'wardenVsBg'] };
  const worst = [];
  for (const w of CFG.themes.active) {
    const skin = SKINS[w] || NEON_SKIN;
    const tw = (w === 'neon') ? CFG.themes.neonEnv : CFG.themes.worlds[w];
    const bg0 = tw.bg0 || CFG.palette.bg0;
    const bg1 = tw.bg1 || CFG.palette.bg1;
    const player = (skin.player && skin.player.body) || CFG.palette.player;
    const enemies = {};
    for (const k of ['mote', 'dart', 'husk', 'spitter']) {
      const c = (skin.enemy && skin.enemy[k]) || CFG.creatures[k].color;
      if (c) enemies[k] = c;
    }
    const warden = (skin.warden && skin.warden.spore) || CFG.creatures.warden.color;
    const proj = skin.proj || CFG.palette.proj;
    const pickup = skin.mote || CFG.palette.mote;
    const exempt = EXEMPT[w] || [];
    const pair = (cat, a, b) => {
      if (exempt.includes(cat)) return;
      const d = dE(a, b);
      worst.push([d, `${w} ${cat} ${a} vs ${b}`]);
      assert(d >= FLOOR[cat], `U: ${w} ${cat}: ΔE ${d.toFixed(1)} < ${FLOOR[cat]} (${a} vs ${b}) — object types must stay tellable apart at a glance`);
    };
    pair('playerVsBg', player, bg0);
    pair('playerVsBg', player, bg1);
    pair('wardenVsBg', warden, bg0);
    pair('wardenVsBg', warden, bg1);
    for (const k of Object.keys(enemies)) {
      const c = enemies[k];
      pair('enemyVsBg', c, bg0);
      pair('enemyVsBg', c, bg1);
      pair('enemyVsPlayer', c, player);
      pair('enemyVsProj', c, proj);
      pair('enemyVsPickup', c, pickup);
    }
  }
  worst.sort((a, b) => a[0] - b[0]);
  console.log(`U colour legibility | ${CFG.themes.active.length} worlds × cross-type ΔE floors (worst: ${worst[0][1]} = ${worst[0][0].toFixed(1)}) — all asserted`);
}

// Case P — the music bed (b55, R55 PLAYER FEEDBACK: "literally one single
// note every 10 seconds, too spread out and random sounding"). The fix is
// structural, so assert the structure: every world has a musical identity,
// and the bar builder is DETERMINISTIC (same inputs, same bar — the anti-
// "random" gate) and BOUNDED (sane density, in-scale degrees, tempo in a
// playable range). The player listens organically.
{
  for (const w of CFG.themes.active) {
    const m = MUSIC_THEMES[w];
    assert(m, `P: ${w} has a musical identity (MUSIC_THEMES entry)`);
    assert(Number.isFinite(m.root) && m.root >= 30 && m.root <= 220, `P: ${w} root in [30, 220] Hz`);
    assert(Array.isArray(m.scale) && m.scale.length >= 3 && m.scale.every((s) => Number.isInteger(s) && s >= 0 && s <= 11), `P: ${w} scale is 3+ integer semitones`);
    // b59: sawtooth + square joined the pluck family as theme timbre (the
    // circuit/storm buzz, the candy/mecha bite) — all four standard waves
    // are real oscillator waves, so the gate is the full set.
    const WAVE = ['sine', 'square', 'sawtooth', 'triangle'];
    assert(WAVE.includes(m.pad) && WAVE.includes(m.pluck), `P: ${w} pad/pluck are real oscillator waves`);
    assert(Number.isFinite(m.bpm) && m.bpm >= 55 && m.bpm <= 100, `P: ${w} base bpm in [55, 100]`);
    assert(Number.isFinite(m.bright) && m.bright >= 200 && m.bright <= 900, `P: ${w} filter brightness in [200, 900]`);
    // R59.3 (device): "I want a change of timbre" — the three new timbre
    // axes must exist and stay in audible range (register can't leave the
    // phone band, note length and echo are multipliers/probabilities).
    const oct = m.oct || (m.root < 61 ? 4 : 3);
    assert(oct >= 3 && oct <= 6, `P: ${w} pluck register in [3, 6] octaves above root`);
    // b59.72 (device: "in the shark theme I don't hear the pluck"): the
    // melody's base (root×oct) must sit at least a FIFTH above the bass
    // pluck's base (root×2) — at ×2 the deeps' melody was IN the bass's
    // band (masked) and on the phone's floor.
    assert(m.root * oct >= m.root * 2 * Math.pow(2, 7 / 12) - 1e-9,
      `P: ${w} the melody sits a fifth above the bass (no same-band masking)`);
    // b59.73 (player: "adjust all levels where the pluck is too low, and
    // create a new rule for it"): THE PHONE PLUCK FLOOR. A sine has no
    // harmonics — the fundamental IS the sound, so it must start above the
    // speaker's cutoff (150 Hz — the same floor documented for the kick
    // drum in b59.67). Square/sawtooth/triangle carry their own upper
    // partials (a square at 147 Hz rings at 294/588 Hz), so their floor is
    // lower (100 Hz).
    const phoneFloor = m.pluck === 'sine' ? 150 : 100;
    assert(m.root * oct >= phoneFloor,
      `P: ${w} the pluck base (${(m.root * oct).toFixed(1)} Hz) clears the phone floor for its timbre (${phoneFloor} Hz)`);
    assert((m.pluckDur || 0.9) >= 0.3 && (m.pluckDur || 0.9) <= 2, `P: ${w} pluck length in [0.3, 2]`);
    assert((m.echo != null ? m.echo : 0.5) >= 0 && (m.echo != null ? m.echo : 0.5) <= 1, `P: ${w} echo probability in [0, 1]`);
  }
  // determinism: the same (world, tier, bar) must give the same bar
  for (const w of ['swamp', 'mecha', 'candy', 'abyss']) {
    const a = buildBar(w, 'calm', 0), b = buildBar(w, 'calm', 0);
    assert(JSON.stringify(a) === JSON.stringify(b), `P: ${w} bars are deterministic (no coin flips)`);
  }
  // structure + bounds on every world × tier
  for (const w of CFG.themes.active) {
    for (const tier of ['calm', 'active', 'intense', 'boss']) {
      const bar = buildBar(w, tier, 0);
      assert(bar.pluck.length === 16 && bar.pulse.length === 16, `P: ${w}/${tier} bar is 16 steps`);
      const nPluck = bar.pluck.filter((d) => d != null).length;
      // b57 (device): "still sparse, disconnect notes" — the cap moved 9 → 10
      // with the calm 4→6 / active 6→8 / intense 8→10 densification (notes
      // also pair into phrases; the floor stays: ambient, not a wall).
      // R59.3 (device): "still a bit sparse in general" — one step denser
      // at every tier: calm 8 / active 10 / intense 12 (boss stays sparse:
      // its drive lives in the pulse/bass/hats, not the melody).
      assert(nPluck >= 3 && nPluck <= 12, `P: ${w}/${tier} pluck density in [3, 12] (tight, not a wall of notes)`);
      for (const d of bar.pluck) if (d != null) assert(d >= 0 && d < MUSIC_THEMES[w].scale.length, `P: ${w}/${tier} pluck degrees are in-scale`);
      const nPulse = bar.pulse.filter(Boolean).length;
      // R59.3: the boss pulse doubles to eighths (8) — the felt tempo
      // change of the Warden drive.
      assert(nPulse >= 2 && nPulse <= 8, `P: ${w}/${tier} pulse count in [2, 8]`);
      assert(bar.bpm >= 50 && bar.bpm <= 140, `P: ${w}/${tier} tempo in [50, 140] (boss drive stays playable)`);
    }
  }
  // the Warden drive is actually different: faster + the tension crunch at step 14
  for (const w of CFG.themes.active) {
    const calm = buildBar(w, 'calm', 0), boss = buildBar(w, 'boss', 0);
    assert(boss.bpm > calm.bpm, `P: ${w} boss tempo > calm tempo (the player's "higher tempo" call)`);
    assert(boss.pluck[14] != null, `P: ${w} boss bar has the tension-crunch note (step 14)`);
    // R59.3 (device): "didn't feel any tempo shift at the warden" — the
    // shift must be FELT: the boss pulse doubles to eighths (intense stays
    // on quarters), so the same bar carries twice the hits.
    assert(boss.pulse[2] && boss.pulse[6] && boss.pulse[10], `P: ${w} boss drive runs the eighth-note pulse (the felt tempo change)`);
  }
  // b59.39: the swarm's density thickens the melody — dens=1 borrows the
  // NEXT tier's rhythm pocket (same world seed, so the pocket holds; only
  // the note count grows). The boss tier ignores it (the fight is tuned,
  // not crowded).
  for (const w of ['neon', 'ocean', 'frost']) {
    const nS = buildBar(w, 'calm', 0, 0, 0).pluck.filter((d) => d != null).length;
    const nT = buildBar(w, 'calm', 0, 0, 1).pluck.filter((d) => d != null).length;
    assert(nT > nS, `P: ${w} a thick swarm (24+ live) thickens the calm melody (${nS} → ${nT} notes)`);
    assert(JSON.stringify(buildBar(w, 'boss', 0, 0, 0)) === JSON.stringify(buildBar(w, 'boss', 0, 0, 1)),
      `P: ${w} the boss bar ignores swarm density (the fight is tuned, not crowded)`);
  }
  // b59.70 (player: "more interesting rhythm patterns for the percussion"):
  // the kit plays the melody's A A B B A A B (fill) form — A bars straight,
  // B bars syncopated (ghost kicks + 8th hats), every 8th bar a 16th snare
  // fill rolls into the new phrase.
  for (const w of ['neon', 'swamp', 'mecha']) {
    const A = buildBar(w, 'calm', 0), B = buildBar(w, 'calm', 2), F = buildBar(w, 'calm', 7);
    assert(A.drums && A.drums.kick.length === 16 && A.drums.snare.length === 16 && A.drums.hat.length === 16,
      `P: ${w} the bar carries the drum grids (16 steps each)`);
    assert(A.drums.kick[0] === 1 && A.drums.kick[8] === 1, `P: ${w} A bar — strong kicks on the downbeats`);
    assert(A.drums.snare[4] === 1 && A.drums.snare[12] === 1, `P: ${w} A bar — the backbeat lands on beats 2 & 4 (the old code fired step 4 only)`);
    assert(A.drums.hat[2] === 1 && A.drums.hat[0] === 0 && A.drums.kick.filter((x) => x === 3).length === 0,
      `P: ${w} A bar — offbeat hats, no syncopation (the straight bar)`);
    assert(B.drums.hat[0] === 1 && B.drums.hat[4] === 1, `P: ${w} B bar — the hats pick up to 8ths`);
    const ghosts = B.drums.kick.filter((x) => x === 3).length;
    assert(ghosts >= 1 && ghosts <= 2, `P: ${w} B bar — 1-2 syncopated ghost kicks (the pocket's swing)`);
    assert(F.drums.snare[12] === 2 && F.drums.snare[13] === 2 && F.drums.snare[14] === 2 && F.drums.snare[15] === 2,
      `P: ${w} the 8th bar — the 16th fill rolls up the last beat`);
    assert(F.drums.hat[14] === 2 && F.drums.hat[15] === 0, `P: ${w} the 8th bar — the open hat leans on the "and of four"`);
    const bossB = buildBar(w, 'boss', 2);
    assert(bossB.drums.kick.filter((x) => x === 3).length === 0 && bossB.drums.snare[4] === 1 && bossB.drums.snare[12] === 1,
      `P: ${w} boss — the drive stays straight (no ghosts) on a full 2-&-4 backbeat`);
    assert(JSON.stringify(buildBar(w, 'calm', 2).drums) === JSON.stringify(buildBar(w, 'calm', 2).drums),
      `P: ${w} the drum grids are deterministic (no coin flips)`);
  }
  // headless safety: the class must no-op cleanly in Node (no AudioContext)
  const g = new GameAudio();
  g.setTheme('swamp'); g.setIntensity(0.5); g.setBoss(true); g.setBoss(false); g.setTheme('mecha');
  g.setPressure(0.5); g.setPressure(1); g.setDensity(1); // b59.39: the per-frame feeds
  assert(true, 'P: GameAudio no-ops headless (setTheme/setIntensity/setBoss/setPressure/setDensity safe without a context)');
  console.log(`P music bed | ${CFG.themes.active.length} worlds × musical identity + deterministic bounded bars + boss drive — all asserted`);
}

// Case Q — the warmup ring (R56 PLAYER CALL, device): "the motes around the
// player are so close they get collected immediately… increase the radius so
// the player actually has to move." Root cause: the old ring (70-115px) sat
// INSIDE the 120px magnet pull (CFG.xp.magnetBase), so the opening motes
// vacuumed in before the first input. The ring must now be (1) outside the
// magnet, (2) on screen at spawn (phone field: 360x800 viewport), (3) still
// close enough to be a "go collect" beat, not a fetch quest.
{
  const g = new Game();
  g.setCamera(360, 800); // the phone field the ring is designed for
  g.start();
  const p = g.player;
  const mag = CFG.xp.magnetBase;
  assert(g.motes.length >= 6, 'Q: the warmup ring is scattered at start');
  let dmin = 1e9, dmax = 0;
  for (const m of g.motes) {
    const d = Math.hypot(m.x - p.x, m.y - p.y);
    dmin = Math.min(dmin, d); dmax = Math.max(dmax, d);
    assert(d > mag, `Q: warmup mote at ${d.toFixed(0)}px is OUTSIDE the magnet pull (${mag}px) — no auto-collect`);
    assert(Math.abs(m.x - p.x) < 180 && Math.abs(m.y - p.y) < 400, 'Q: warmup motes spawn on screen (phone field 180x400 half-extent)');
  }
  assert(dmax < 320, `Q: the farthest warmup mote (${dmax.toFixed(0)}px) stays a "go collect" beat, not a fetch quest`);
  console.log(`Q warmup ring | 8 motes outside the magnet, on screen, reachable — all asserted (d ${dmin.toFixed(0)}-${dmax.toFixed(0)}px vs magnet ${mag})`);
}

// Case R — b57 mechanic cards (player: "add more mutations like this — not
// just tuning a number/stat"). Each card is a BEHAVIOR, so each is measured
// as one (hermetic: pinned player, cleared field, known damage).
{
  const dt = 1 / 60;

  // --- Delayed Fuse: the dash leaves a bomb at its origin; 3s fuse; the
  //     blast is flat (OVERDRIVE off) and the level scales dmg + radius.
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.stats.damage = 0; p.xpNext = 1e9;
    p.stats.dashBomb = 1;
    g.glow = 10; // OVERDRIVE off: the blast stays flat
    const px = p.x, py = p.y;
    g.input.up = g.input.down = g.input.left = g.input.right = false;
    g.input.dash = true;
    g.update(dt); // the dash triggers this frame: the bomb lands at (px, py)
    g.input.dash = false;
    assert(g.bombs.length === 1, 'R: delayed fuse — the dash leaves a bomb');
    const b = g.bombs[0];
    assert(Math.abs(b.x - px) < 1 && Math.abs(b.y - py) < 1, 'R: delayed fuse — the bomb is at the dash ORIGIN');
    // Pin a mote at the blast and let the fuse burn out.
    const bm = makeEnemy('mote', px, py, 1);
    bm.hp = 1e4; bm.maxHp = 1e4;
    for (let i = 0; i < 240 && g.bombs.length; i++) {
      g.enemies.length = 0; g.enemies.push(bm);
      bm.x = px; bm.y = py; // pin: the swarm would chase out of the blast
      p.x = px; p.y = py;
      g.glow = 10;
      g.update(dt);
    }
    assert(g.bombs.length === 0, 'R: delayed fuse — the bomb burns out');
    // R59: the base blast is 10x the base projectile (device) — the assert
    // tracks the config, not a literal.
    assert(Math.abs(bm.hp - (1e4 - CFG.dashBomb.dmg)) < 1e-6,
      `R: delayed fuse — the L1 blast does flat ${CFG.dashBomb.dmg} (${bm.hp})`);
    // Level scaling + the live cap (the oldest bomb burns out).
    p.stats.dashBomb = 3;
    p.dashCd = 0; p.dashActive = false;
    g.input.dash = true; g.update(dt); g.input.dash = false;
    assert(g.bombs.length === 1, 'R: delayed fuse — a fresh dash arms a fresh bomb');
    assert(g.bombs[0].radius > b.radius && g.bombs[0].dmg > b.dmg,
      'R: delayed fuse — level 3 is wider AND harder than level 1');
    for (let i = 0; i < 6; i++) {
      p.dashCd = 0; p.dashActive = false;
      g.input.dash = true; g.update(dt); g.input.dash = false;
    }
    assert(g.bombs.length <= CFG.dashBomb.maxLive,
      `R: delayed fuse — the live cap holds (${g.bombs.length}/${CFG.dashBomb.maxLive})`);
  }

  // --- b59.159: the blast eats its own trail --------------------------------
  // Device: "a bomb indicator that should have disappeared has remained,
  // coloured in the ember colours" — the Emberwake band and the dash bomb
  // are born at the SAME coordinates, and the band outlives the fuse, so a
  // white-hot trail head lingered on the dead bomb's spot. Contract: on
  // detonation the band's start advances along the path by the blast radius
  // (a stub shorter than a readable cap is removed entirely).
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.stats.damage = 0; p.xpNext = 1e9;
    p.stats.fireRate = 0;
    g.glow = 0;
    g.director.timer = 1e9; g.director.sieged = true; // hermetic: no spawns, no autofire
    p.stats.dashBomb = 1;
    DEEP_CARDS.find((c) => c.id === 'emberwake').apply(g);
    g.input.up = g.input.down = g.input.left = g.input.right = false;
    const px = p.x, py = p.y;
    g.input.dash = true; g.update(dt); g.input.dash = false;
    for (let i = 0; p.dashActive && i < 30; i++) g.update(dt); // let the band grow out
    const bd = g.dashEmbers[0];
    const x1_0 = bd.x1, y1_0 = bd.y1;
    const L0 = Math.hypot(bd.x2 - bd.x1, bd.y2 - bd.y1);
    assert(g.bombs.length === 1 && g.bombs[0].band === bd,
      'T: blast eats trail — the bomb is tied to its own dash\'s band');
    // b59.160 root-cause pin: the blink phase must be a REAL number from
    // the first tick. Un-initialised, `b.phase += …` yields NaN, and the
    // render's withAlpha(…) emits rgba(…,NaN) — an invalid colour the
    // canvas SILENTLY REFUSES: the assignment never happens and the ring
    // strokes with the last strokeStyle left on the canvas (the enemy's
    // attack line — white line → white ring, red line → red ring; off
    // the band's gradient → the ring "culled" everywhere but the trail).
    for (let i = 0; i < 5; i++) g.update(dt);
    assert(g.bombs.length === 1 && Number.isFinite(g.bombs[0].phase),
      'T: the bomb\'s blink phase is finite from tick one (a NaN phase poisons the ring\'s strokeStyle)');
    for (let i = 0; i < 5; i++) g.update(dt); // spend the extra ticks before the eat loop
    const bx = g.bombs[0].x, by = g.bombs[0].y;
    for (let i = 0; i < 240 && g.bombs.length; i++) {
      p.x = bx; p.y = by; // pin the player (the swarm would chase)
      g.glow = 0;
      g.update(dt);
    }
    assert(g.bombs.length === 0, 'T: blast eats trail — the bomb itself is gone');
    const ddx = bd.x2 - x1_0, ddy = bd.y2 - y1_0;
    const eat = Math.min(CFG.dashBomb.radius, L0 - 24);
    const ex = x1_0 + (ddx / L0) * eat, ey = y1_0 + (ddy / L0) * eat;
    assert(Math.abs(bd.x1 - ex) < 0.01 && Math.abs(bd.y1 - ey) < 0.01,
      `T: blast eats trail — the head advances ${eat.toFixed(0)}px along the path (no ember orb on the dead bomb's spot)`);
    // the short-band edge: a stub under the readable cap is removed, not
    // left as a glowing dot
    g.input.dash = true; p.dashCd = 0; p.dashActive = false;
    g.update(dt); g.input.dash = false;
    for (let i = 0; p.dashActive && i < 30; i++) g.update(dt);
    const bd2 = g.dashEmbers[g.dashEmbers.length - 1];
    bd2.x2 = bd2.x1 + 10; bd2.y2 = bd2.y1; // stub: 10px band
    for (let i = 0; i < 240 && g.bombs.length; i++) {
      p.x = g.bombs[0].x; p.y = g.bombs[0].y;
      g.glow = 0;
      g.update(dt);
    }
    assert(!g.dashEmbers.includes(bd2), 'T: blast eats trail — a stub band is removed, not left as a dot');
  }

  // --- Chain Arc: a landed shot leaps to the nearest OTHER creature for
  //     half the shot's damage; out-of-range stays untouched. L2 hops again.
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    g.glow = 10; // flat numbers
    const px = p.x, py = p.y;
    const mk = (dx) => { const e = makeEnemy('mote', px + dx, py, 1); e.hp = 1e4; e.maxHp = 1e4; return e; };
    const aA = mk(5);    // the primary
    const aB = mk(105);  // 100px out: in arc range (160)
    const aC = mk(500);  // out of range
    const shotArc = (lvl) => {
      p.stats.arc = lvl;
      const a1 = mk === undefined ? null : aA; // (no-op, keeps the names honest)
      aA.hp = aB.hp = aC.hp = 1e4;
      const sh = makeProjectile(aA.x, aA.y, 0, p.stats, false);
      sh.dmg = 20;
      g.projectiles.push(sh);
      for (let i = 0; i < 5 && !sh.dead; i++) {
        g.enemies.length = 0; g.enemies.push(aA, aB, aC);
        g.update(dt);
      }
      return { aA: aA.hp, aB: aB.hp, aC: aC.hp };
    };
    const L1 = shotArc(1);
    assert(Math.abs(L1.aA - (1e4 - 20)) < 1e-6, 'R: arc — the primary hit lands flat');
    assert(Math.abs(L1.aB - (1e4 - 10)) < 1e-6, `R: arc — the nearest other takes 50% (${L1.aB})`);
    assert(aC.hp === 1e4, 'R: arc — out-of-range is untouched');
    assert(g.arcs.length >= 1, 'R: arc — the zap telegraphs');
    const L2 = shotArc(2);
    // b59.31: max 10 — the hop grows 50% + 5%/level (L2 = 55%).
    assert(Math.abs(L2.aB - (1e4 - 11)) < 1e-6, `R: arc — level 2 hits harder (55%, ${L2.aB})`);
    p.stats.arc = 0;
  }

  // --- Boomerang: the shot turns home after 45% of its range, folds back
  //     into the player, and the return leg can strike again.
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    g.glow = 10;
    p.stats.boomerang = 1;
    p.stats.fireRate = 0; // hermetic: no auto-fire
    const px = p.x, py = p.y;
    const bo = makeProjectile(p.x + 5, p.y, Math.PI, p.stats, false); // out to the left
    g.projectiles.push(bo);
    let turned = false;
    for (let i = 0; i < 400 && !bo.dead; i++) {
      g.enemies.length = 0;
      g.update(dt);
      if (bo.returning) turned = true;
    }
    assert(turned, 'R: boomerang — the shot turns home after most of its range');
    assert(bo.dead, 'R: boomerang — the shot folds back into the player');
    // The return leg strikes again: a mote pinned on the way home gets hit.
    const rb = makeEnemy('mote', 0, 0, 1);
    rb.hp = 1e4; rb.maxHp = 1e4;
    const bo2 = makeProjectile(p.x + 5, p.y, Math.PI, p.stats, false);
    g.projectiles.push(bo2);
    for (let i = 0; i < 400 && !bo2.dead; i++) {
      g.enemies.length = 0;
      if (bo2.returning) {
        g.enemies.push(rb);
        rb.x = (bo2.x + px) / 2; rb.y = (bo2.y + py) / 2; // pin on the return line
      }
      g.update(dt);
    }
    assert(rb.hp < 1e4, `R: boomerang — the return leg strikes again (${rb.hp})`);
    // R59.1 (device: "the shot didn't return — it just hit the warden
    // twice"): the return leg must NOT re-hit an enemy the shot already
    // struck on the way out. A piercing shot clips a high-hp enemy on the
    // out path, turns home, and meets the SAME enemy on the return line —
    // it may take the outward hit and nothing else.
    const rb2 = makeEnemy('mote', px - 120, py, 1);
    rb2.hp = 1e4; rb2.maxHp = 1e4;
    const bo3 = makeProjectile(p.x + 5, p.y, Math.PI, p.stats, false);
    bo3.pierce = 1; // survives the outward clip so it still turns home
    g.projectiles.push(bo3);
    for (let i = 0; i < 400 && !bo3.dead; i++) {
      g.enemies.length = 0;
      g.enemies.push(rb2);
      if (bo3.returning) { rb2.x = (bo3.x + px) / 2; rb2.y = (bo3.y + py) / 2; }
      else { rb2.x = px - 120; rb2.y = py; }
      g.update(dt);
    }
    assert(Math.abs(rb2.hp - (1e4 - p.stats.damage)) < 1e-6,
      `R: boomerang — the return leg never re-hits the same enemy (${rb2.hp} vs ${1e4 - p.stats.damage})`);
    p.stats.boomerang = 0;
  }

  // --- b59.136 Seismic/Faultline (Shatter retired with Gravity Well): a
  //     dashing wave leaves a crack line through the feet — a creature on
  //     the band takes 1× shot damage ONCE per line (no re-bite), bosses
  //     are exempt (the wave's own convention), the line heals over 2s.
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9; p.stats.damage = 50;
    p.stats.seismic = 1;
    g.apexChosen.seismic = 'faultline';
    const px = p.x, py = p.y;
    p.facing = 0; // the line runs along the dash direction (the +x axis)
    g.glow = 0; // fresh runs START in OVERDRIVE (glow 100) — it would ×1.2 the bite
    p.stats.fireRate = 0; // b59.148: the pin is about the LINE, not the gun — and the
      // per-frame projectile clear below can't stop a SAME-FRAME hit (a shot fired
      // in updateFiring flies and lands in the projectile loop of the very same
      // update). With the dash push retired, the un-pushed mote sat exactly where
      // the first post-dash shot could reach it in one frame; the gun is out.
    const dash = () => { p.dashCd = 0; p.dashActive = false; g.input.dash = true; g.update(dt); g.input.dash = false; };
    dash();
    assert(g.dashFaults.length === 1, 'R: faultline — a dashing wave leaves a crack line');
    const fl = g.dashFaults[0];
    assert(Math.abs(fl.x - px) < 60 && Math.abs(fl.y - py) < 60,
      'R: faultline — the line is at the DASH position (a line you placed, not a corpse)');
    // The auto-aim is retired for the read (the pin is about the LINE, not
    // the gun) — the player's own shots would otherwise reach the mote.
    const stepN = (n) => { for (let i = 0; i < n; i++) { g.update(dt); g.projectiles.length = 0; } };
    // ON the line (130px along it, inside the 140px half-length + radius;
    // the 15px halfW + 12px mote radius swallows the band), placed AFTER
    // the dash so the wave's instant hit never touched it: exactly one
    // bite, 1× shot.
    const m1 = makeEnemy('mote', px + 130, py, 1);
    m1.hp = m1.maxHp = 1e4; m1.speed = 0;
    g.enemies.push(m1);
    stepN(30);
    assert(Math.abs(m1.hp - (1e4 - 50)) < 1e-6,
      `R: faultline — crossing the crack takes 1× shot damage (${(1e4 - m1.hp).toFixed(0)})`);
    stepN(60);
    assert(Math.abs(m1.hp - (1e4 - 50)) < 1e-6,
      'R: faultline — a lingering creature is not re-bitten (one bite per line, per creature)');
    // The Warden is exempt — the deck's boss convention, same as the wave.
    const wd = makeEnemy('warden', px - 100, py, 1);
    wd.maxHp = wd.hp = 1e9; wd.speed = 0;
    g.enemies.push(wd);
    stepN(5);
    assert(wd.hp === 1e9, 'R: faultline — the Warden is exempt (the line is a dash bonus, the wave is too)');
    // The crack heals over its life and closes.
    stepN(150);
    assert(g.dashFaults.length === 0, 'R: faultline — the crack heals out (2s, then gone)');
    p.stats.seismic = 0;
  }

  // (b57 late cut: the Phantom and Hunt Mark sub-tests are retired with the
  // cards — the player wanted the dash kept to three effects.)

  // --- Slipstream (skill; b59.28, replaces Parry — player device call:
  //     "only the Warden does projectiles, it's not as valuable"): a dash
  //     leaves a WAKE — +30% move speed for a while (L2: longer). The dash
  //     itself is unchanged (its own speedMul); the wake is what the
  //     seconds AFTER the dash inherit.
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    p.stats.fireRate = 0; // hermetic: no auto-fire
    p.stats.slipstream = 1;
    g.input.up = g.input.down = g.input.left = g.input.right = false;
    g.input.dash = true; g.update(dt); g.input.dash = false;
    // b59.31: max 10 — the wake is 1.2s + 0.1s/level (old: [1.2, 1.8]).
    assert(p.slipT > CFG.slipstream.durBase - dt * 2 && p.slipT <= CFG.slipstream.durBase,
      `R: slipstream — the dash arms the wake (slipT ${p.slipT.toFixed(2)})`);
    g.input.up = true;
    let guard = 0;
    while (p.dashActive && guard++ < 30) g.update(dt); // let the dash's own burst finish
    let v1 = 0;
    for (let i = 0; i < 60; i++) { g.update(dt); v1 = Math.max(v1, Math.hypot(p.vx, p.vy)); }
    assert(v1 > p.stats.speed * 1.15, `R: slipstream — the wake carries the 1.3× (${v1.toFixed(0)} px/s vs base ${p.stats.speed})`);
    // The wake expires — plain speed returns to base.
    p.slipT = 0.02;
    for (let i = 0; i < 80; i++) g.update(dt);
    const v2 = Math.hypot(p.vx, p.vy);
    assert(p.slipT <= 0 && v2 < p.stats.speed * 1.05, `R: slipstream — the wake fades (slipT ${p.slipT.toFixed(2)}, ${v2.toFixed(0)} px/s)`);
    // L2: the wake is LONGER (the dash itself still unchanged).
    p.stats.slipstream = 2;
    p.dashCd = 0; p.dashActive = false; p.slipT = 0;
    g.input.dash = true; g.update(dt); g.input.dash = false;
    assert(p.slipT > (CFG.slipstream.durBase + CFG.slipstream.durStep) - dt * 2 && p.slipT <= CFG.slipstream.durBase + CFG.slipstream.durStep,
      `R: slipstream — level 2's wake is longer (slipT ${p.slipT.toFixed(2)})`);
    // b59.147 apexes: Slip Gate's clean 2×, Wake Field's 25%, Wake Current's
    // trail pull (Long Wake's blunt is retired).
    // Slip Gate: the wake lasts 2× longer (the whole duration, levels in).
    g.apexChosen.slipstream = 'slipgate';
    p.dashCd = 0; p.dashActive = false; p.slipT = 0;
    g.input.dash = true; g.update(dt); g.input.dash = false;
    const gateT = (CFG.slipstream.durBase + CFG.slipstream.durStep) * 2; // L2 × 2
    assert(Math.abs(p.slipT - gateT) < dt * 2, `R: Slip Gate — the wake is 2× longer (slipT ${p.slipT.toFixed(2)} vs ${gateT.toFixed(2)})`);
    g.apexChosen.slipstream = null;
    // Wake Field: +25% firing rate inside the wake (same window, more shots).
    g.glow = 0; // the start-of-run OVERDRIVE would tax the firing-rate math
    g.apexChosen.slipstream = 'wakefield';
    const foeW = makeEnemy('mote', p.x + 250, p.y, 1);
    foeW.speed = 0; foeW.hp = 1e9; foeW.maxHp = 1e9;
    g.director.timer = 1e9; g.director.sieged = true;
    p.stats.fireRate = 4;
    p.slipT = 10; // the wake stays live for the whole 4s window
    g.projectiles.length = 0;
    g.fireT = 0; // the hermetic fireRate-0 stretch backlogged fireT (a test artifact)
    const s0 = g.shotN;
    for (let i = 0; i < 240; i++) { g.enemies.length = 0; g.enemies.push(foeW); g.update(dt); }
    const wakeShots = g.shotN - s0;
    g.apexChosen.slipstream = null;
    g.projectiles.length = 0;
    g.fireT = 0;
    const s1 = g.shotN;
    for (let i = 0; i < 240; i++) { g.enemies.length = 0; g.enemies.push(foeW); g.update(dt); }
    const baseShots = g.shotN - s1;
    assert(wakeShots - baseShots >= 3 && wakeShots <= baseShots * 1.3, `R: Wake Field — +25% firing rate inside the wake (${wakeShots} vs ${baseShots} shots in 4s)`);
    // Wake Current: creatures near the dash's path are dragged toward it
    // while the wake is live; the Warden (boss) is exempt; the pull ends
    // with the wake.
    g.apexChosen.slipstream = 'wakecurrent';
    p.stats.fireRate = 0;
    g.input.up = g.input.down = g.input.left = g.input.right = false;
    p.dashCd = 0; p.dashActive = false; p.slipT = 0;
    g.input.dash = true; g.update(dt); g.input.dash = false;
    const tr = p.wakeTrail;
    assert(tr && Math.hypot(tr.x2 - tr.x1, tr.y2 - tr.y1) > 10, 'R: Wake Current — the dash records its path as the current line');
    const mx0 = (tr.x1 + tr.x2) / 2, my0 = (tr.y1 + tr.y2) / 2;
    let lx = tr.x2 - tr.x1, ly = tr.y2 - tr.y1;
    const ll = Math.hypot(lx, ly) || 1; lx /= ll; ly /= ll;
    const nx = -ly, ny = lx; // the line's unit normal
    const m1 = makeEnemy('mote', mx0 + nx * 60, my0 + ny * 60, 1);
    m1.speed = 0; m1.hp = 1e9; m1.maxHp = 1e9;
    const m2 = makeEnemy('mote', mx0 - nx * 60, my0 - ny * 60, 1);
    m2.speed = 0; m2.boss = true; m2.hp = 1e9; m2.maxHp = 1e9; // the Warden's grammar
    g.enemies.length = 0; g.enemies.push(m1, m2);
    p.slipT = 3; // the wake is live for the pull window
    const d0 = Math.hypot(m1.x - mx0, m1.y - my0);
    for (let i = 0; i < 60; i++) { g.enemies.length = 0; g.enemies.push(m1, m2); g.update(dt); }
    const d1 = Math.hypot(m1.x - mx0, m1.y - my0);
    assert(d1 < d0 - 10, `R: Wake Current — the creature is dragged toward the dash's path (${d0.toFixed(0)}px → ${d1.toFixed(0)}px)`);
    assert(Math.hypot(m2.x - (mx0 - nx * 60), m2.y - (my0 - ny * 60)) < 1, 'R: Wake Current — the Warden (boss) is not pulled');
    // The pull dies with the wake.
    p.slipT = 0;
    const d2 = Math.hypot(m1.x - mx0, m1.y - my0);
    for (let i = 0; i < 30; i++) { g.enemies.length = 0; g.enemies.push(m1, m2); g.update(dt); }
    assert(Math.abs(Math.hypot(m1.x - mx0, m1.y - my0) - d2) < 1, 'R: Wake Current — the pull ends with the wake');
  }

  // --- Spitter lunge (b59.23): the windup (fireCd + mouth tell) ends in a
  //     telegraphed overshoot-lunge — locked direction, past the player's
  //     spot, then a stall; contact-only, no projectile is ever spawned.
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    p.stats.fireRate = 0;
    const sp = makeEnemy('spitter', p.x + 250, p.y, 1);
    sp.fireCd = 0.01; // one tick from the pounce
    g.enemies.length = 0; g.enemies.push(sp);
    g.input.up = g.input.down = g.input.left = g.input.right = false;
    let guard = 0;
    while (sp.state !== 'lunge' && guard++ < 120) g.update(dt);
    assert(sp.state === 'lunge', `R: spitter — the windup ends in a LUNGE (state after ${guard} ticks)`);
    const ax = sp.x, ay = sp.y, asp = sp.lungeSpd;
    assert(sp.lungeSpd > sp.speed * 2, `R: spitter — the lunge is a burst (${sp.lungeSpd.toFixed(0)} vs ${sp.speed} px/s)`);
    assert(sp.lungeDist > 250 + 100, 'R: spitter — the lunge overshoots the player\'s spot (distance locked past the player)');
    let sawLunge = false;
    guard = 0;
    while (sp.state !== 'stall' && guard++ < 600) { sawLunge = true; g.update(dt); }
    assert(sawLunge && sp.state === 'stall', `R: spitter — the lunge runs to its overshoot, then STALLS (${guard} ticks)`);
    const lx = sp.x - ax, ly = sp.y - ay;
    const travelled = Math.hypot(lx, ly);
    assert(travelled > sp.lungeDist - asp * dt * 2 && travelled < sp.lungeDist + asp * dt * 2,
      `R: spitter — it travelled exactly its locked distance (${travelled.toFixed(0)} vs ${sp.lungeDist.toFixed(0)}px)`);
    guard = 0;
    while (sp.state !== 'chase' && guard++ < 120) g.update(dt);
    assert(sp.state === 'chase' && sp.fireCd > 1.5, 'R: spitter — after the stall it resumes spacing on a fresh windup');
    assert(g.enemyProjectiles.length === 0, 'R: spitter — contact-only: it never threw a projectile');
  }

  // --- Long Shot (skill): distance is damage — the farther the shot flew,
  //     the harder it lands. Static targets so the travel is exact.
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    g.glow = 10;
    p.stats.range = 1;
    p.stats.fireRate = 0; // hermetic: no auto-fire
    const px = p.x, py = p.y;
    const near = makeEnemy('mote', px + 10, py, 1);
    near.speed = 0; near.hp = 1e4; near.maxHp = 1e4;
    g.enemies.push(near);
    const s1 = makeProjectile(near.x, near.y, 0, p.stats, false);
    s1.dmg = 20;
    g.projectiles.push(s1);
    g.update(dt);
    assert(near.hp > 1e4 - 21.5 && near.hp < 1e4 - 19.5, 'R: long shot — point-blank lands ~flat');
    const far = makeEnemy('mote', px + 700, py, 1); // b59.156: 600px out (the new full-bonus distance)
    far.speed = 0; far.hp = 1e4; far.maxHp = 1e4;
    g.enemies.length = 0; g.enemies.push(far);
    const s2 = makeProjectile(px + 100, py, 0, p.stats, false); // flies ~600px
    s2.dmg = 20;
    g.projectiles.push(s2);
    for (let i = 0; i < 90 && !s2.dead; i++) { g.enemies.length = 0; g.enemies.push(far); g.update(dt); }
    assert(s2.dead, 'R: long shot — the far shot lands');
    const farDmg = 1e4 - far.hp;
    assert(farDmg > 30 && farDmg < 45,
      `R: long shot — a far shot (~600px) hits far harder (${farDmg.toFixed(1)} vs ~20 flat)`);
    // Level 2: the ramp climbs to ×3.
    p.stats.range = 2;
    const far2 = makeEnemy('mote', px + 700, py, 1); // b59.156: 600px out
    far2.speed = 0; far2.hp = 1e4; far2.maxHp = 1e4;
    g.enemies.length = 0; g.enemies.push(far2);
    const s3 = makeProjectile(px + 100, py, 0, p.stats, false);
    s3.dmg = 20;
    g.projectiles.push(s3);
    for (let i = 0; i < 90 && !s3.dead; i++) { g.enemies.length = 0; g.enemies.push(far2); g.update(dt); }
    const far2Dmg = 1e4 - far2.hp;
    assert(far2Dmg > 50 && far2Dmg < 65, `R: long shot — level 2 climbs to ×3 (${far2Dmg.toFixed(1)})`);
    // b59.150 Long Barrel apex: the round swells as it flies. Travel is
    // pre-staged so the growth curve is EXACT (the update adds one
    // step of speed×dt before the growth math runs).
    g.apexChosen.range = 'longbarrel';
    g.enemies.length = 0;
    const step = p.stats.projSpeed * dt;
    const bb = makeProjectile(px, py, 0, p.stats, false);
    g.projectiles.push(bb);
    bb.travel = -step; g.update(dt); // → 0px
    assert(Math.abs(bb.radius - bb.baseRadius) < 1e-9, 'R: long barrel — at the muzzle the round is base size');
    bb.travel = 300 - step; g.update(dt); // → 300px
    assert(Math.abs(bb.radius - bb.baseRadius * 1.25) < 1e-9, 'R: long barrel — halfway (300px) the round is 25% larger');
    bb.travel = 700 - step; g.update(dt); // → 700px (past the 600px cap)
    assert(Math.abs(bb.radius - bb.baseRadius * 1.5) < 1e-9, 'R: long barrel — past 600px the round is capped at 50% larger');
    g.apexChosen.range = null;
  }

  console.log('R new mechanics| fuse, arc, boomerang, faultline (b59.136 — the well retired), slipstream (b59.147: Slip Gate 2×, Wake Field 25%, Wake Current trail pull — Long Wake retired), long shot + long barrel (b59.150) — all asserted');
}

// --- O: b59.134 — the companions: the Friend (rear-arc trailer, rides the
//     dash, takes half, shatters, re-summons) + the Moons (the solid ring) ---
{
  // --- Friend: the summon --------------------------------------------------
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    const fr = MUTATIONS.find((c) => c.id === 'friend');
    assert(fr && fr.max === 8 && fr.apex.length === 3, 'O: Friend — the card is a max-8 active with a 3-way apex');
    p.stats.glowMult = 0; // kill-glow out: the bill math must be exact
    fr.apply(g);
    g.glow = 100;
    p.facing = 0; // heading +x: he spawns spawnDist (100) BEHIND (−x), then roams free (b59.144)
    g.update(1 / 60);
    const k = p.kin;
    assert(k && k.alive, 'O: Friend — 80+ drive summons him (the bill is paid)');
    assert(g.glow < 20 && g.glow > 15, `O: Friend — the summon costs 80 drive (left ${g.glow.toFixed(1)})`);
    // b59.144: no fixed rear-arc spot — he spawns behind the heading at the
    // spawn distance and then free-roams (a 1-frame wander is a few px).
    assert(k.x < p.x && Math.hypot(k.x - p.x, k.y - p.y) < 150, 'O: Friend — he spawns behind your heading, at the spawn distance (now free-roaming)');
    assert(k.maxHp === 30, 'O: Friend — lv1 pool is 30');
    // He fires his own shots with his own power (your shot damage × the dial).
    const foe = makeEnemy('mote', p.x + 300, p.y + 100, 1);
    foe.hp = 1e9; foe.maxHp = 1e9;
    g.enemies.push(foe);
    const n0 = g.projectiles.length;
    for (let i = 0; i < 90; i++) g.update(1 / 60);
    assert(g.projectiles.length > n0, 'O: Friend — he fires at the nearest enemy');
    const kshot = g.projectiles[g.projectiles.length - 1];
    assert(Math.abs(kshot.dmg - p.stats.damage) < 1e-9, 'O: Friend — his shot is your shot power × 1.0 (lv1)');
    // Upgrade: the dial grows (HP + damage multiplier per level).
    fr.apply(g); fr.apply(g);
    g.update(1 / 60); // he re-summons? no — he's alive; the dials read fresh
    assert(g.kinMaxHp() === 50 && Math.abs(g.kinDmgMul() - 1.5) < 1e-9,
      `O: Friend — lv3 = 50 HP / ×1.5 damage (got ${g.kinMaxHp()}/${g.kinDmgMul()})`);
    // He takes HALF of everything (the FE fold).
    k.hp = k.maxHp;
    g.damageKin(40, null);
    assert(Math.abs(k.hp - (k.maxHp - 20)) < 1e-9, 'O: Friend — incoming damage runs at the 0.5× dial');
    for (let i = 0; i < 40; i++) g.update(1 / 60); // out of the hit's i-frames
    // Shatter + the 2s re-summon (and the bill again).
    g.damageKin(1e6, null);
    assert(!k.alive && k.deadT === 0, 'O: Friend — overkill shatters him');
    g.glow = 200;
    for (let i = 0; i < 60; i++) g.update(1 / 60); // 1s
    assert(!p.kin.alive, 'O: Friend — he stays dead through the first second');
    const gPre = g.glow;
    for (let i = 0; i < 70; i++) g.update(1 / 60); // 2s (+1 frame float margin)
    assert(p.kin.alive && p.kin.hp === g.kinMaxHp(), 'O: Friend — at 2s the game pays the bill and he\'s back, fresh');
    assert(g.glow <= gPre - 70, `O: Friend — the re-summon pays the bill again (${gPre.toFixed(1)} → ${g.glow.toFixed(1)})`);
    // A broke meter: he stays dead until you can pay.
    for (let i = 0; i < 70; i++) g.update(1 / 60); // out of the spawn invuln first
    g.damageKin(1e6, null);
    assert(!p.kin.alive, 'O: Friend — overkill shatters him (second time)');
    g.glow = 10;
    for (let i = 0; i < 150; i++) g.update(1 / 60);
    assert(!p.kin.alive, 'O: Friend — no bill, no friend (the cost is real)');
    // b59.166 (player: "does it try to spend the drive anyway and waste
    // them without summoning?"): the bill is charged ONLY on the spawn —
    // a failed attempt (meter can't pay) spends nothing. glow at 79 (one
    // short of the 80 cost), the friend dead from the block above: the
    // 2s re-summon fires, fails quietly, and the meter loses ONLY the
    // lawful decay (G.decay × time — nothing else spends it here: the
    // kill-glow is parked at line 3333, Flare Dash is parked below, and
    // the 79 < 80 cost makes the bill unpayable).
    const dfSave = p.stats.dashFlare; p.stats.dashFlare = 0;
    g.glow = 79;
    for (let i = 0; i < 130; i++) g.update(1 / 60); // ≥ the 2s re-summon window
    const floor = 79 - CFG.glow.decay * (130 / 60) - 0.01;
    assert(g.glow >= floor && !p.kin.alive, `O: Friend — a failed attempt spends NO drive (glow ${g.glow.toFixed(1)}; decay-only floor ${floor.toFixed(1)}, friend not summoned)`);
    p.stats.dashFlare = dfSave;
    // The re-roll (b59.131): the friend is a LIVE BODY, not a stat — a
    // hand that doesn't re-deal him unwinds him (no ghost firing without
    // the card); a hand that does keeps him.
    g.glow = 200;
    for (let i = 0; i < 130; i++) g.update(1 / 60); // out of the 2s: him back, alive
    assert(p.kin && p.kin.alive, 'O: Friend — alive again before the re-roll');
    g.rerollBuild();
    if (p.stats.kin === 0) assert(p.kin === null, 'O: Friend — the re-roll without the card unwinds the friend (no ghost)');
    else assert(p.kin && p.kin.alive, 'O: Friend — a re-dealt hand keeps the friend');
  }
  // --- b59.156: Warden AoE reaches the friend on HIS OWN radius (device:
  //     "some aoe wardens don't hit the friend" — a blast that lands on a
  //     free-roaming friend, far from you, used to do nothing) ---------------
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    const fr = MUTATIONS.find((c) => c.id === 'friend');
    p.stats.glowMult = 0;
    fr.apply(g);
    g.glow = 100;
    p.facing = 0;
    g.update(1 / 60);
    const k = p.kin;
    assert(k && k.alive, 'O2: Warden AoE — the friend is summoned');
    // a disc blast centred ON the friend (150px from you — outside threatHit's
    // ~20px window) hits him at his 0.5× dial.
    k.x = p.x + 150; k.y = p.y; k.hp = k.maxHp; k.invuln = 0;
    g.kinDisc(k.x, k.y, 40, 20, null); // 20 → 10 at the 0.5× dial: a hit, not a shatter
    assert(k.hp < k.maxHp, 'O2: Warden AoE — a disc blast centred on the friend (150px from you) hits him');
    // the same blast centred on YOU, with the friend 150px away, does not reach him.
    k.hp = k.maxHp; k.invuln = 0;
    g.kinDisc(p.x, p.y, 40, 20, null);
    assert(k.hp === k.maxHp, 'O2: Warden AoE — a disc blast at you (friend 150px away) does not reach him');
    // the shockwave ring crosses the friend (200px out) while the player sits
    // at the ring's centre (nowhere near the line) — the hit is HIS, not yours.
    k.x = p.x + 200; k.y = p.y; k.hp = k.maxHp; k.invuln = 0;
    g.shockwave = { x: p.x, y: p.y, r: 195, max: 500, speed: 230, hit: false, kinHit: false, dmgMul: 1 };
    const playerHp0 = p.hp;
    g.update(1 / 60);
    assert(k.hp < k.maxHp, 'O2: Warden AoE — the shockwave ring crosses the friend (200px out) on his own radius');
    assert(p.hp === playerHp0, 'O2: Warden AoE — that ring at 195px does not reach the player at the centre');
  }
  // --- Moons: the solid ring ------------------------------------------------
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    const mo = MUTATIONS.find((c) => c.id === 'moons');
    assert(mo && mo.max === 8 && mo.apex.length === 3, 'O: Moons — the card is a max-8 active with a 3-way apex');
    mo.apply(g); mo.apply(g);
    assert(p.stats.moons === 2, 'O: Moons — level = moons on the ring');
    // b59.144 (device: orbit 300 + the shove is GONE): at that radius the
    // moon's per-frame tangential drift (speed × radius ≈ 11px) is large, so
    // the foe is aligned radially outward from the moon's position AFTER the
    // one-frame phase advance (θ = speed/60; moonPhase starts at 0) — a clean
    // overlap at the ring's edge.
    const M = CFG.moons;
    const th = M.speed / 60;
    const foe = makeEnemy('mote', p.x + Math.cos(th) * (M.radius + 5), p.y + Math.sin(th) * (M.radius + 5), 1);
    foe.hp = 1e9; foe.maxHp = 1e9;
    g.enemies.push(foe);
    const r0 = Math.hypot(foe.x - p.x, foe.y - p.y);
    g.update(1 / 60);
    assert(foe.hp < 1e9, 'O: Moons — a touch bites (one shot of damage)');
    // b59.144: NO shove (player: "I didn't want that") — the only thing that
    // moves the foe is its own crawl toward you (inward).
    const r1 = Math.hypot(foe.x - p.x, foe.y - p.y);
    assert(r1 <= r0 + 3, `O: Moons — the bite does NOT shove (radial ${r0.toFixed(1)}→${r1.toFixed(1)}px)`);
    // Edge-triggered: a lingering overlap does NOT re-bite.
    const hp1 = foe.hp;
    g.update(1 / 60);
    assert(foe.hp === hp1, 'O: Moons — a held overlap is one bite (re-arms only after leaving)');
    // The Warden is chipped, never shoved (he may walk his own chase —
    // toward the player, −x — but a shove would put him +35 out).
    const w = makeEnemy('warden', p.x + M.radius, p.y, 1);
    w.hp = 1e9; w.maxHp = 1e9;
    g.enemies.push(w);
    const wx = w.x;
    g.update(1 / 60);
    assert(w.hp < 1e9 && w.x < wx + 10, 'O: Moons — the Warden takes the bite but keeps his ground (no shove)');
  }
  console.log('O companions | friend (b59.144 free roam: leash/flee/shoot, dash-carried, snap-back; 0.5×, shatter+re-summon, own shots) + moons (4×, orbit 300, edge-bite ring, the shove is GONE, the Warden chips) — all asserted');
}

// --- O2: b59.145 — the apex rework (player sign-off): Friend (Taunt Cry /
//     Marksman / Shell Fire), Moons (Lunar Pull / Binary / Far Orbit),
//     Split Shot (Rim Shot / Backfire / Shotgun), Piercing (the homing
//     base + Lance Barrage / Deep Cut / Double Tap) ------------------------
{
  // --- Friend/Taunt Cry: the shout turns the room on him ----------------
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    const fr = MUTATIONS.find((c) => c.id === 'friend');
    p.stats.glowMult = 0;
    fr.apply(g);
    g.apexChosen.friend = 'taunt';
    g.glow = 100;
    p.facing = 0;
    g.update(1 / 60);
    const k = p.kin;
    assert(k && k.alive, 'O2: Taunt Cry — the friend is summoned');
    k.tauntCd = 0.01; // force the shout on the next frame
    g.update(1 / 60);
    assert(k.tauntT === 10 && k.tauntCd === 30, 'O2: Taunt Cry — the shout runs 10s, the clock resets to 30s');
    // The swarm faces HIM: a mote beside the friend walks toward the friend.
    const mote = makeEnemy('mote', k.x + 250, k.y, 1);
    mote.hp = 1e9; mote.maxHp = 1e9;
    g.enemies.push(mote);
    // The friend free-roams — pin his spot so the measurement is the mote's
    // walk, not his wander (the harness re-pin pattern).
    const kx0 = k.x, ky0 = k.y;
    const md0 = Math.hypot(mote.x - k.x, mote.y - k.y);
    for (let i = 0; i < 10; i++) { g.update(1 / 60); k.x = kx0; k.y = ky0; }
    const md1 = Math.hypot(mote.x - kx0, mote.y - ky0);
    assert(md1 < md0 - 5, `O2: Taunt Cry — mid-shout the swarm faces the friend (${md0.toFixed(1)}→${md1.toFixed(1)}px)`);
    // The Warden's walk turns with the room too (base chase only). The friend
    // stays pinned so the measurement is the Warden's walk, not his wander.
    const w = makeEnemy('warden', p.x + 400, p.y + 400, 1);
    w.hp = 1e9; w.maxHp = 1e9; w.state = 'chase'; w.stateT = 5;
    g.enemies.push(w);
    const wd0 = Math.hypot(w.x - kx0, w.y - ky0);
    for (let i = 0; i < 6; i++) { g.update(1 / 60); k.x = kx0; k.y = ky0; }
    const wd1 = Math.hypot(w.x - kx0, w.y - ky0);
    assert(wd1 < wd0 - 3, `O2: Taunt Cry — the Warden's walk follows the shout (${wd0.toFixed(1)}→${wd1.toFixed(1)}px)`);
    // A shattered friend ends the shout: out of the spawn i-frames, then
    // the shatter, and a fresh mote walks back toward YOU.
    for (let i = 0; i < 70; i++) g.update(1 / 60);
    g.damageKin(1e6, null);
    assert(!p.kin.alive, 'O2: Taunt Cry — the friend shatters');
    const m2 = makeEnemy('mote', p.x + 200, p.y, 1);
    m2.hp = 1e9; m2.maxHp = 1e9;
    g.enemies.push(m2);
    const pd0 = Math.hypot(m2.x - p.x, m2.y - p.y);
    for (let i = 0; i < 10; i++) g.update(1 / 60);
    const pd1 = Math.hypot(m2.x - p.x, m2.y - p.y);
    assert(pd1 < pd0 - 2, 'O2: Taunt Cry — the friend is dead and the room turns back on you');
  }
  // --- Friend/Marksman: the spotlight ------------------------------------
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    const fr = MUTATIONS.find((c) => c.id === 'friend');
    p.stats.glowMult = 0;
    fr.apply(g);
    g.apexChosen.friend = 'marksman';
    g.glow = 100;
    p.facing = 0;
    g.update(1 / 60);
    const k = p.kin;
    const foe = makeEnemy('mote', k.x + 150, k.y, 1);
    foe.hp = 1e9; foe.maxHp = 1e9;
    g.enemies.push(foe);
    let marked = false;
    for (let i = 0; i < 120 && !marked; i++) { g.update(1 / 60); marked = (foe.mmT || 0) > 0; }
    assert(marked, 'O2: Marksman — a friend hit brands the target');
    const h0 = foe.hp;
    g.damageEnemy(foe, 10, false);
    assert(Math.abs((h0 - foe.hp) - 12) < 1e-9, `O2: Marksman — the mark is +20% from you (got ${(h0 - foe.hp).toFixed(2)})`);
  }
  // --- Friend/Shell Fire: the burst on impact -----------------------------
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    const fr = MUTATIONS.find((c) => c.id === 'friend');
    p.stats.glowMult = 0;
    fr.apply(g);
    g.apexChosen.friend = 'shellfire';
    g.glow = 100;
    p.facing = 0;
    g.update(1 / 60);
    const k = p.kin;
    const foe = makeEnemy('mote', k.x + 150, k.y + 100, 1);
    const ally2 = makeEnemy('mote', k.x + 160, k.y + 140, 1); // 40px off the line, inside the 60px burst
    foe.hp = 1e9; foe.maxHp = 1e9; ally2.hp = 1e9; ally2.maxHp = 1e9;
    g.enemies.push(foe); g.enemies.push(ally2);
    let burst = false;
    for (let i = 0; i < 180 && !burst; i++) { g.update(1 / 60); burst = ally2.hp < 1e9; }
    assert(burst, 'O2: Shell Fire — the friend\'s shot bursts on impact (the off-line neighbor is hit too)');
  }
  // --- Moons/Lunar Pull: the well inside the ring --------------------------
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    const mo = MUTATIONS.find((c) => c.id === 'moons');
    mo.apply(g);
    g.apexChosen.moons = 'lunarpull';
    g.update(1 / 60);
    assert(Math.abs(p.moonPhase - CFG.moons.speed * 1.5 / 60) < 1e-9, 'O2: Lunar Pull — the orbit runs 50% faster');
    // A mote inside the ring crawls at half pace; one outside walks full.
    const in1 = makeEnemy('mote', p.x + 150, p.y, 1);
    const out1 = makeEnemy('mote', p.x + 450, p.y, 1);
    in1.hp = 1e9; in1.maxHp = 1e9; out1.hp = 1e9; out1.maxHp = 1e9;
    g.enemies.push(in1); g.enemies.push(out1);
    const ix0 = in1.x, ox0 = out1.x;
    g.update(1 / 60);
    const din = ix0 - in1.x, dout = ox0 - out1.x;
    assert(din > 0 && dout > 1.9 * din, `O2: Lunar Pull — inside the ring is 50% slow (in ${din.toFixed(3)} vs out ${dout.toFixed(3)}px)`);
    // The Warden: the WALK slows, the CHARGE does not.
    const w = makeEnemy('warden', p.x + 150, p.y, 1);
    w.hp = 1e9; w.maxHp = 1e9; w.state = 'chase'; w.stateT = 5;
    g.enemies.push(w);
    const wx0 = w.x;
    g.update(1 / 60);
    const dwalk = wx0 - w.x;
    w.state = 'charge'; w.charge = Math.PI; w.stateT = 0.5; // dash toward the player (−x)
    const wx1 = w.x;
    g.update(1 / 60);
    const dcharge = wx1 - w.x;
    assert(dwalk > 0 && dcharge > 3 * dwalk, `O2: Lunar Pull — the Warden's charge keeps its pace (walk ${dwalk.toFixed(2)} vs charge ${dcharge.toFixed(2)}px)`);
  }
  // --- Moons/Binary + Far: the ring geometry (sim = draw) ------------------
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    const mo = MUTATIONS.find((c) => c.id === 'moons');
    mo.apply(g); mo.apply(g);
    g.apexChosen.moons = 'binary';
    g.update(1 / 60);
    assert(p.moonGeom && p.moonGeom.count === 4 && p.moonGeom.size === 12 && p.moonGeom.orbit === 300,
      'O2: Binary Moons — two half-moons per moon (lv2 → 4 at half size)');
    g.apexChosen.moons = 'far';
    g.update(1 / 60);
    assert(p.moonGeom.orbit === 600, 'O2: Far Orbit — the ring runs at double distance (600)');
  }
  // --- Split/Rim Shot: the wall that returns -------------------------------
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    g.apexChosen.split = 'rimshot';
    g.arena = { x: p.x, y: p.y, r: 150, t: 0 }; // a small room: the far rim is reachable
    const pr = makeProjectile(p.x, p.y, 0, p.stats, false);
    g.splitApex(pr);
    g.projectiles.push(pr);
    for (let i = 0; i < 84; i++) g.update(1 / 60);
    assert(pr.bounced, 'O2: Rim Shot — a shot that reaches the arena rim reflects');
    // (life-expired shots are culled from the array without setting .dead —
    // the position is the pin: a second bounce would turn it back inside.)
    assert(pr.x < p.x - 300, `O2: Rim Shot — it bounces ONCE (it crossed the far rim with no second bounce — x ${pr.x.toFixed(1)})`);
  }
  // --- Split/Backfire: the twin at 180° ------------------------------------
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    g.apexChosen.split = 'backfire';
    const foe = makeEnemy('mote', p.x + 300, p.y, 1);
    foe.hp = 1e9; foe.maxHp = 1e9;
    g.enemies.push(foe);
    for (let i = 0; i < 60 && g.projectiles.length === 0; i++) g.update(1 / 60);
    assert(g.projectiles.length === 2, `O2: Backfire — the shot fires a twin (got ${g.projectiles.length} bolts)`);
    const vx = g.projectiles.map((q) => q.vx);
    assert(vx.some((v) => v > 0) && vx.some((v) => v < 0), 'O2: Backfire — one bolt flies at the target, the twin flies behind you');
  }
  // --- Split/Shotgun: the 3× / 300px tax -----------------------------------
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    g.apexChosen.split = 'shotgun';
    const foe = makeEnemy('mote', p.x + 400, p.y, 1); // beyond 300: it must survive
    foe.speed = 0; foe.hp = 1e9; foe.maxHp = 1e9;
    g.enemies.push(foe);
    for (let i = 0; i < 60 && g.projectiles.length === 0; i++) g.update(1 / 60);
    const pr = g.projectiles[0];
    assert(Math.abs(pr.dmg - p.stats.damage * 3) < 1e-9, `O2: Shotgun — 3× the shot damage (got ×${(pr.dmg / p.stats.damage).toFixed(2)})`);
    assert(pr.rangeCap === 300, 'O2: Shotgun — the round carries the 300px cap');
    for (let i = 0; i < 180; i++) g.update(1 / 60);
    assert(foe.hp === 1e9, 'O2: Shotgun — the round vanishes at 300px (the 400px foe is unscathed)');
  }
  // --- Piercing base: the STRAIGHT pierce + the once-per-creature ledger -----
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    g.glow = 0; // the start-of-run OVERDRIVE would tax the exact-damage math
    const pc = MUTATIONS.find((c) => c.id === 'pierce');
    pc.apply(g); // pierce 1
    g.director.timer = 1e9; g.director.sieged = true; // hermetic: no ambient strays
    // A and B sit on the shot line: the straight shot runs through A, then B.
    const A = makeEnemy('mote', p.x + 200, p.y, 1);
    const B = makeEnemy('mote', p.x + 300, p.y, 1);
    A.speed = 0; B.speed = 0;
    A.hp = 1e9; A.maxHp = 1e9; B.hp = 1e9; B.maxHp = 1e9;
    g.enemies.length = 0; g.enemies.push(A, B);
    for (let i = 0; i < 60 && g.projectiles.length === 0; i++) g.update(1 / 60);
    const pr = g.projectiles[0];
    assert(!pr.homing && pr.pierceLedger && pr.hitN instanceof Map, 'O2: Piercing — the base shot is straight (no homing) and carries the per-creature ledger');
    p.stats.fireRate = 0; // one salvo is the whole test
    for (let i = 0; i < 120; i++) { g.enemies.length = 0; g.enemies.push(A, B); g.update(1 / 60); }
    assert(!g.projectiles.includes(pr), 'O2: Piercing — the shot runs out (pierce spent after two creatures)');
    assert(Math.abs(A.hp - (1e9 - pr.dmg)) < 1e-9, `O2: Piercing — the shot strikes A exactly ONCE (${(1e9 - A.hp).toFixed(2)} off)`);
    assert(Math.abs(B.hp - (1e9 - pr.dmg)) < 1e-9, `O2: Piercing — then it runs through the next UNHIT creature (B) and strikes it once`);
    // The ledger holds even against a crafted shot aimed back at a struck body.
    const A2 = makeEnemy('mote', p.x + 20, p.y, 1);
    A2.speed = 0; A2.hp = 1e9; A2.maxHp = 1e9;
    g.enemies.length = 0; g.enemies.push(A2);
    const c2 = makeProjectile(p.x - 30, p.y, 0, p.stats, false);
    c2.pierceLedger = true; c2.hitN = new Map([[A2, 1]]);
    g.projectiles.push(c2);
    for (let i = 0; i < 30; i++) { g.enemies.length = 0; g.enemies.push(A2); g.update(1 / 60); }
    assert(A2.hp === 1e9, 'O2: Piercing — a shot never re-strikes a creature it has already struck');
  }
  // --- Piercing + Seeker: the synergy arms the homing piercing missile -------
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    const pc = MUTATIONS.find((c) => c.id === 'pierce'); pc.apply(g); // pierce 1
    const sc = MUTATIONS.find((c) => c.id === 'seeker'); sc.apply(g); // seeker 1
    g.director.timer = 1e9; g.director.sieged = true;
    const foe = makeEnemy('mote', p.x + 300, p.y, 1);
    foe.speed = 0; foe.hp = 1e9; foe.maxHp = 1e9;
    g.enemies.length = 0; g.enemies.push(foe);
    for (let i = 0; i < 60 && g.projectiles.length === 0; i++) g.update(1 / 60);
    const main = g.projectiles.find((q) => !q.seeker);
    const bolt = g.projectiles.find((q) => q.seeker);
    assert(main && main.homing && main.pierceLedger, 'O2: Seeker synergy — the main shot now HOMES when the Seeker card is built');
    assert(bolt && bolt.seeker && bolt.pierceLedger && bolt.pierce === p.stats.pierce, 'O2: Seeker synergy — the extra homing bolt ALSO pierces (inherits the ledger + the pierce)');
  }
  // --- Piercing/Lance Barrage: three in a line detonates --------------------
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    g.glow = 0; // the start-of-run OVERDRIVE would tax the exact-damage math
    const pc = MUTATIONS.find((c) => c.id === 'pierce');
    pc.apply(g); pc.apply(g); pc.apply(g); // pierce 3
    g.apexChosen.pierce = 'lance';
    g.director.timer = 1e9; g.director.sieged = true; // hermetic: no ambient strays
    // The line is spaced 170px apart — the detonation fires where the shot
    // strikes C (~17px short of C's centre, toward B) and reaches 120+radius,
    // so only the off-line target D is caught; A, B, C pay their one shot each.
    const A = makeEnemy('mote', p.x + 150, p.y, 1);
    const B = makeEnemy('mote', p.x + 320, p.y, 1);
    const C = makeEnemy('mote', p.x + 490, p.y, 1);
    const D = makeEnemy('mote', p.x + 500, p.y + 80, 1); // the splash target, off the line
    for (const m of [A, B, C, D]) { m.speed = 0; m.hp = 1e9; m.maxHp = 1e9; }
    g.enemies.length = 0; g.enemies.push(A, B, C, D);
    for (let i = 0; i < 60 && g.projectiles.length === 0; i++) g.update(1 / 60);
    const pr = g.projectiles[0];
    p.stats.fireRate = 0;
    for (let i = 0; i < 120; i++) { g.enemies.length = 0; g.enemies.push(A, B, C, D); g.update(1 / 60); }
    assert(pr.dead, 'O2: Lance Barrage — the line detonates on the third creature (the shot is spent)');
    for (const [m, n] of [[A, 'A'], [B, 'B'], [C, 'C']])
      assert(Math.abs(m.hp - (1e9 - pr.dmg)) < 1e-9, `O2: Lance Barrage — the line ran through ${n} for one shot each`);
    assert(Math.abs(D.hp - (1e9 - 2 * pr.dmg)) < 1e-9, `O2: Lance Barrage — the detonation strikes the off-line target for 2× the shot`);
  }
  // --- Piercing/Deep Cut: the line extends itself ---------------------------
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    g.glow = 0; // the start-of-run OVERDRIVE would tax the exact-damage math
    const pc = MUTATIONS.find((c) => c.id === 'pierce');
    pc.apply(g); // pierce 1
    g.apexChosen.pierce = 'deepcut';
    g.director.timer = 1e9; g.director.sieged = true; // hermetic: no ambient strays
    const A = makeEnemy('mote', p.x + 200, p.y, 1);
    A.speed = 0; A.hp = 1e9; A.maxHp = 1e9;
    g.enemies.length = 0; g.enemies.push(A);
    for (let i = 0; i < 60 && g.projectiles.length === 0; i++) g.update(1 / 60);
    const pr = g.projectiles[0];
    p.stats.fireRate = 0;
    let maxTravel = 0;
    for (let i = 0; i < 100; i++) {
      g.enemies.length = 0; g.enemies.push(A); g.update(1 / 60);
      if (!pr.dead) maxTravel = Math.max(maxTravel, pr.travel);
    }
    assert(pr.extN === 1, 'O2: Deep Cut — a passed creature extends the line (extN = 1)');
    assert(maxTravel > CFG.weapon.projLife * CFG.weapon.projSpeed, `O2: Deep Cut — the shot flies past its base range (${maxTravel.toFixed(0)} vs ${CFG.weapon.projLife * CFG.weapon.projSpeed}px)`);
    // b59.146: Deep Cut is travel-ONLY — the extension no longer widens the
    // homing reach. A 658px target is outside the base 600px, and extN 1
    // must NOT pull it into reach (the homing clause moved out with the
    // base homing).
    const B = makeEnemy('mote', p.x + 100, p.y + 650, 1); // 658px out
    B.speed = 0; B.hp = 1e9; B.maxHp = 1e9;
    g.enemies.length = 0; g.enemies.push(B);
    const wide = makeProjectile(p.x, p.y, 0, p.stats, false);
    wide.homing = true; wide.pierceLedger = true; wide.extN = 1; wide.hitN = new Map();
    g.projectiles.push(wide);
    for (let i = 0; i < 30; i++) { g.enemies.length = 0; g.enemies.push(B); g.update(1 / 60); }
    assert(wide.angle < 0.05, `O2: Deep Cut — travel-only: extN 1 does NOT widen the homing reach (a 658px target stays out, angle ${wide.angle.toFixed(2)})`);
  }
  // --- Piercing/Double Tap: two strikes on the pass ---------------------------
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    g.glow = 0; // the start-of-run OVERDRIVE would tax the exact-damage math
    const pc = MUTATIONS.find((c) => c.id === 'pierce');
    pc.apply(g); // pierce 1
    g.apexChosen.pierce = 'doubletap';
    g.director.timer = 1e9; g.director.sieged = true; // hermetic: no ambient strays
    // Collision: the shot crosses the body ONCE and strikes it TWICE (2×).
    const A = makeEnemy('mote', p.x + 20, p.y, 1);
    A.speed = 0; A.hp = 1e9; A.maxHp = 1e9;
    g.enemies.length = 0; g.enemies.push(A);
    const c1 = makeProjectile(p.x - 30, p.y, 0, p.stats, false);
    c1.pierceLedger = true; c1.hitN = new Map();
    g.projectiles.push(c1);
    for (let i = 0; i < 12; i++) { g.enemies.length = 0; g.enemies.push(A); g.update(1 / 60); }
    assert(Math.abs(A.hp - (1e9 - 2 * c1.dmg)) < 1e-9, `O2: Double Tap — one pass lands TWO strikes (2× the shot, ${(1e9 - A.hp).toFixed(2)} off)`);
    assert(c1.hitN.get(A) === 2, 'O2: Double Tap — the body is marked at its full share (cap) in one pass');
    // Steering: a body marked at the cap is SPENT — the homing shot skips it
    // and flies straight (no re-acquire; the old "second strike" is gone).
    g.projectiles.length = 0;
    const A2 = makeEnemy('mote', p.x + 100, p.y, 1);
    A2.speed = 0; A2.hp = 1e9; A2.maxHp = 1e9;
    g.enemies.length = 0; g.enemies.push(A2);
    const re = makeProjectile(p.x, p.y, 0, p.stats, false);
    re.homing = true; re.pierceLedger = true; re.hitN = new Map([[A2, 2]]);
    g.projectiles.push(re);
    for (let i = 0; i < 40; i++) { g.enemies.length = 0; g.enemies.push(A2); g.update(1 / 60); }
    assert(re.angle < 0.05, `O2: Double Tap — a body at the cap is spent and skipped (straight flight, angle ${re.angle.toFixed(2)})`);
    // The base ledger (cap 1) behaves the same: a struck-once body is spent.
    g.apexChosen.pierce = null;
    g.projectiles.length = 0;
    const A3 = makeEnemy('mote', p.x + 100, p.y, 1);
    A3.speed = 0; A3.hp = 1e9; A3.maxHp = 1e9;
    g.enemies.length = 0; g.enemies.push(A3);
    const ctl = makeProjectile(p.x, p.y, 0, p.stats, false);
    ctl.homing = true; ctl.pierceLedger = true; ctl.hitN = new Map([[A3, 1]]);
    g.projectiles.push(ctl);
    for (let i = 0; i < 40; i++) { g.enemies.length = 0; g.enemies.push(A3); g.update(1 / 60); }
    assert(ctl.angle < 0.05, 'O2: Double Tap — under the base ledger (cap 1) the struck body is spent and skipped');
  }
  // --- Seeker/Chaos Jump: the bolt that ate its prey leaps to keep hunting ---
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    g.glow = 0; // the start-of-run OVERDRIVE would tax the exact-damage math
    const pc = MUTATIONS.find((c) => c.id === 'pierce'); pc.apply(g); // pierce 1
    const sc = MUTATIONS.find((c) => c.id === 'seeker'); sc.apply(g); // seeker 1
    g.apexChosen.seeker = 'chaos';
    g.director.timer = 1e9; g.director.sieged = true; // hermetic: no ambient strays
    // A is the only creature: the bolt homes to it, strikes it (the pierce
    // keeps it alive), and with A spent in its ledger it finds no fresh
    // target in range — so it leaps 300px to a random bearing (once).
    const A = makeEnemy('mote', p.x + 250, p.y, 1);
    A.speed = 0; A.hp = 1e9; A.maxHp = 1e9;
    g.enemies.length = 0; g.enemies.push(A);
    for (let i = 0; i < 60 && g.projectiles.length === 0; i++) g.update(1 / 60);
    const bolt = g.projectiles.find((q) => q.seeker);
    assert(bolt && bolt.pierceLedger, 'O2: Chaos Jump — the seeker bolt carries the pierce ledger (the synergy that lets it survive its hit)');
    p.stats.fireRate = 0;
    let prevX = bolt.x, prevY = bolt.y, leaped = false, leapD = 0;
    for (let i = 0; i < 120; i++) {
      g.enemies.length = 0; g.enemies.push(A);
      g.update(1 / 60);
      if (bolt.chaosUsed && !leaped) {
        leaped = true;
        leapD = Math.hypot(bolt.x - prevX, bolt.y - prevY);
      }
      prevX = bolt.x; prevY = bolt.y;
    }
    assert(leaped, 'O2: Chaos Jump — the bolt leaps once after striking, with no target in range');
    assert(Math.abs(leapD - 300) < 15, `O2: Chaos Jump — the leap is 300px in a random direction (got ${leapD.toFixed(0)}px)`);
    assert(bolt.chaosUsed === true, 'O2: Chaos Jump — the leap is once per bolt');
  }
  // --- b59.155: Chaos Jump is GATED on its apex — base Seeker+Piercing
  //     (no apex) must NOT leap (device: "projectiles jumping around the
  //     warden" — the ungated leap fired on early builds with no apexes) ---
  {
    const { g } = makeGame();
    g.start();
    const p = g.player;
    p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
    g.glow = 0;
    const pc = MUTATIONS.find((c) => c.id === 'pierce'); pc.apply(g); // pierce 1
    const sc = MUTATIONS.find((c) => c.id === 'seeker'); sc.apply(g); // seeker 1
    // No apexChosen.seeker — the Chaos Jump apex is NOT picked here.
    g.director.timer = 1e9; g.director.sieged = true;
    const A = makeEnemy('mote', p.x + 250, p.y, 1);
    A.speed = 0; A.hp = 1e9; A.maxHp = 1e9;
    g.enemies.length = 0; g.enemies.push(A);
    for (let i = 0; i < 60 && g.projectiles.length === 0; i++) g.update(1 / 60);
    const bolt = g.projectiles.find((q) => q.seeker);
    assert(bolt && bolt.pierceLedger, 'O2: no-apex seeker — the bolt carries the pierce ledger');
    p.stats.fireRate = 0;
    let prevX = bolt.x, prevY = bolt.y, maxJump = 0;
    for (let i = 0; i < 120; i++) {
      g.enemies.length = 0; g.enemies.push(A);
      g.update(1 / 60);
      const j = Math.hypot(bolt.x - prevX, bolt.y - prevY);
      if (j > maxJump) maxJump = j;
      prevX = bolt.x; prevY = bolt.y;
    }
    assert(bolt.chaosUsed === false, 'O2: no-apex seeker — the Chaos Jump apex is off, so the bolt never leaps');
    assert(maxJump < 40, `O2: no-apex seeker — no 300px teleport (largest single-frame move ${maxJump.toFixed(0)}px)`);
  }
  console.log('O2 apex rework | friend (Taunt Cry retargets swarm+Warden, shatter ends it, Marksman +20% mark, Shell Fire burst) + moons (Lunar Pull 50% field/walk-only boss slow, Binary 4×12, Far 600) + split (Rim Shot one bounce, Backfire 180° twin, Shotgun 3×/300px) + pierce (straight base, Seeker synergy homing, once-ledger, Lance 3-line detonation, Deep Cut travel-only, Double Tap 2-strike on the pass) + seeker (Chaos Jump 300px once-per-bolt leap, gated on its apex) — all asserted');
}

// --- S: theme acts (R59.20) — the EIGHT surviving named verbs ---------
// b59.38 (player): the eleven b59.28 twists were REPLACED by twelve
// world-unique SIGNATURES (Case X) — this case pins the eight named
// verbs that survive unchanged: strike, well, ball, stomp, meteor,
// overclock, spore, aegis. Uniform per act: a gate assert (its phase,
// never another world) + a forced-state assert (the act actually does
// what it claims).
{
  const { g } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6; p.stats.damage = 0; p.stats.presence = 0; p.stats.overload = 0; p.xpNext = 1e9;
  const gate = (theme, phase, verb, twist) => {
    g.theme = theme;
    return actAvailable(g, { phase, kind: 'warden' }, verb, twist);
  };
  // b59.67 (QA isolation): the arena rim is a HARD WALL — the strike block
  // ends with the player 900px out, clamped to the rim, and a pinned
  // player is exactly where a test Warden pins against them (a permanent
  // 0.6s contact cadence that turned "exactly ONE hit" into a chain of
  // hits). Each sub-block stages its furniture relative to p, so every
  // sub-block re-centres the player at the arena's heart first. The
  // velocity is killed too: the well block's dash leaves a residual p.vx
  // that decays asymptotically (damp never lands on exactly 0), and the
  // strict `ballX === p.x` lock assert reads even a 1e-30 drift as a
  // re-centre. (When the player was rim-pinned, the clamp re-assigned the
  // same value every frame and masked this.)
  const recentre = () => { if (g.arena) { p.x = g.arena.x; p.y = g.arena.y; } p.vx = 0; p.vy = 0; };
  // the gates themselves — the learnability contract + world ownership
  assert(!gate('storm', 0, 'strike') && !gate('storm', 1, 'strike'), 'S: the strike is never in the phase-0/1 read');
  assert(gate('storm', 2, 'strike') && gate('storm', 3, 'strike'), 'S: the Tempest owns the strike from phase 2');
  assert(!gate('neon', 3, 'strike') && !gate('garden', 3, 'strike'), 'S: acts are world-owned — no other world gets the strike');
  // b59.38: the myth's statues and the pantry's scoop twists are replaced
  // by the world's signatures (the GAZE, the COOKING) — pinned in Case X.

  // the strike: a channel through the player's LAST position — on the line
  // it lands, off the line it doesn't (the CROSS window is the read).
  g.theme = 'storm';
  {
    const w = makeEnemy('warden', p.x + 500, p.y, 1);
    w.maxHp = 1e9; w.hp = 1e9;
    w.state = 'strike'; w.stateT = 0.05;
    w.strikeX = p.x; w.strikeY = p.y; w.strikeAng = 0; // a horizontal line through the player
    g.enemies.push(w);
    const hp0 = p.hp;
    let guard = 0;
    while (w.state === 'strike' && guard++ < 10) g.update(1 / 60); // the windup expires, the bolt lands
    assert(w.state === 'chase', `S: the strike lands and returns to the hunt (${w.state})`);
    const dmg = hp0 - p.hp;
    assert(Math.abs(dmg - w.dmg * CFG.warden.acts.strike.dmgMul) < 1, `S: on the channel — the strike rides the Warden's tier dmg (${dmg.toFixed(1)})`);
    // off the cross: safe (the player crossed both bolts during the windup —
    // b59.158: the Tempest fires TWO perpendicular bolts, so "off" means off
    // BOTH lines, not just the first)
    p.invuln = 0;
    p.x = p.x + 200; p.y = p.y + 200; // off the horizontal AND the 90° bolt
    const hp1 = p.hp;
    w.state = 'strike'; w.stateT = 0.05;
    guard = 0;
    while (w.state === 'strike' && guard++ < 10) g.update(1 / 60); // the cross lands OFF the player
    assert(p.hp === hp1, 'S: off the cross — crossed both bolts, safe');
    // b59.158 (player: "should do two lines, the second at 90°"): a body on
    // ONLY the second bolt (off the first) still pays — the cross is real,
    // not a redraw of the first line.
    p.invuln = 0; p.hurtChain = 0;
    w.strikeX = p.x; w.strikeY = p.y; w.strikeAng = 0; // first bolt: horizontal
    p.y = p.y - 300; // on the 90° bolt (x = strikeX), 300 off the horizontal
    const hp1b = p.hp;
    w.state = 'strike'; w.stateT = 0.05;
    guard = 0;
    while (w.state === 'strike' && guard++ < 10) g.update(1 / 60);
    const dmg1b = hp1b - p.hp;
    assert(Math.abs(dmg1b - w.dmg * CFG.warden.acts.strike.dmgMul) < 1, `S: second bolt at 90° — on it alone still lands (${dmg1b.toFixed(1)})`);
    // QA gap fold: the math is rotation-invariant and the band is INFINITE —
    // a vertical line lands at the same damage, and being far down the line
    // is no escape (the only outs are crossing, i-frames, or dash).
    // (hurtChain reset: the chained-hurt spiral would escalate the second
    // hit ×1.15 — the strike must be judged at its own damage, like the
    // first block.)
    p.invuln = 0; p.hurtChain = 0;
    w.state = 'strike'; w.stateT = 0.05;
    w.strikeX = p.x; w.strikeY = p.y; w.strikeAng = Math.PI / 2;
    const hp2 = p.hp;
    let guard2 = 0;
    while (w.state === 'strike' && guard2++ < 10) g.update(1 / 60);
    const dmg2 = hp2 - p.hp;
    assert(Math.abs(dmg2 - w.dmg * CFG.warden.acts.strike.dmgMul) < 1, `S: vertical channel — same math at any angle (${dmg2.toFixed(1)})`);
    p.invuln = 0; p.hurtChain = 0;
    p.y += 900; // far DOWN the vertical line — still on it
    const hp3 = p.hp;
    w.state = 'strike'; w.stateT = 0.05;
    guard2 = 0;
    while (w.state === 'strike' && guard2++ < 10) g.update(1 / 60);
    const dmg3 = hp3 - p.hp;
    assert(Math.abs(dmg3 - w.dmg * CFG.warden.acts.strike.dmgMul) < 1, 'S: along the channel — the band is infinite, you cannot out-run it');
  }
  // b59.38: the statues + scoop forced-state blocks are gone with the
  // twists (the world's signatures are pinned in Case X).
  // b59.25: the red giant's THE STAR FALLS — the new verb `well`
  // (phase 1+ — b59.67: dropped from phase 2 so the d6-8 fight owns it).
  // The well NEVER damages: the player drifts (the room leans), motes and
  // stray shots witness it, and DASHING breaks the pull. The fairness
  // invariant is the config numbers: the near-side drift must stay under
  // the player's own speed (holding the stick away always wins).
  g.theme = 'space';
  assert(!gate('space', 0, 'well'), 'S: the well is never in the phase-0 read');
  assert(gate('space', 1, 'well') && gate('space', 2, 'well') && gate('space', 3, 'well'), 'S: the red giant owns the well from phase 1 (b59.67: 2+ → 1+ — the d6-8 heartbeat)');
  assert(!gate('ocean', 3, 'well') && !gate('candy', 3, 'well'), 'S: acts are world-owned — no other world gets the well');
  assert(CFG.warden.acts.well.force < CFG.player.speed, `S: the fairness invariant — the near-side drift (${CFG.warden.acts.well.force}) is under the player's own speed (${CFG.player.speed})`);
  // b59.140 (player: "match hitbox to draw (1:1)" — the candy copy report):
  // the boss's VISIBLE mass IS the boss. The six drawn-body scales moved
  // from render.js into the sim (tune.rScale — radius only, HP/speed and
  // the swarm untouched): the draw and the contact read the same number,
  // so the 1:1 campaign rule holds by construction.
  {
    const AUDIT = { candy: 1.3, space: 1.5, desert: 2.16, numbers: 2.0, swamp: 1.6, mecha: 1.15 };
    for (const [th, rs] of Object.entries(AUDIT)) {
      const { g: gT } = makeGame(); gT.start(); gT.theme = th;
      const bw = makeEnemy('warden', 0, 0, 1);
      applyWorldTune(bw, gT);
      assert(Math.abs(bw.radius - CFG.creatures.warden.radius * (CFG.themes.worlds[th].tune.scale || 1) * rs) < 1e-6,
        `S: ${th} — the Warden's contact radius IS its drawn body (r ${bw.radius} = ${CFG.creatures.warden.radius} × scale × ${rs})`);
      const mob = makeEnemy('mote', 0, 0, 1);
      applyWorldTune(mob, gT);
      assert(Math.abs(mob.radius - CFG.creatures.mote.radius * (CFG.themes.worlds[th].tune.scale || 1)) < 1e-6,
        `S: ${th} — the swarm keeps its tuned size (rScale is the boss's own mass, not the world's)`);
      // b60.3 (player): the world scale keeps the Warden's MASS and PACE,
      // not its health — the meat is the depth table alone. The swarm keeps
      // the full "bigger + tougher + slower" identity.
      assert(bw.hp === CFG.creatures.warden.hp && bw.maxHp === CFG.creatures.warden.hp,
        `S: ${th} — the Warden's meat is depth-only (hp unscaled by the world's ${CFG.themes.worlds[th].tune.scale || 1}× scale)`);
      assert(Math.abs(mob.hp - CFG.creatures.mote.hp * (CFG.themes.worlds[th].tune.scale || 1)) < 1e-6,
        `S: ${th} — the swarm keeps its tuned toughness (hp × scale)`);
    }
    // the original symptom, closed: the candy Warden's two-body reach now
    // crosses the 112px echo offset — the copy is no longer geometry-safe.
    const { g: gC2 } = makeGame(); gC2.start(); gC2.theme = 'candy';
    const cw = makeEnemy('warden', 0, 0, 1);
    applyWorldTune(cw, gC2);
    assert((cw.radius + CFG.player.radius) * 2 > CFG.deep.simulacrum.offset,
      `S: candy — the Warden can now touch BOTH bodies (2×${(cw.radius + CFG.player.radius)}px > ${CFG.deep.simulacrum.offset}px offset)`);
  }
  {
    // the earlier blocks' furniture (Wardens, sentinels, strays) doesn't
    // hunt into this test — the no-damage assert below is exact, so the
    // field must be deterministic (strafe phases made it flaky, R59.26)
    recentre();
    for (const e of g.enemies) e.dead = true;
    const w = makeEnemy('warden', p.x + 380, p.y, 1);
    w.maxHp = 1e9; w.hp = 1e9; w.phase = 1; // b59.67: the well is a phase-1+ verb
    w.state = 'wellSwell'; w.stateT = CFG.warden.acts.well.swell;
    w.wellAmt = 0;
    g.enemies.push(w);
    g.update(1 / 60);
    assert(w.wellAmt > 0 && w.wellAmt < 1, `S: the swell is the tell — the pull ramps in (wellAmt ${w.wellAmt.toFixed(2)})`);
    let guard = 0;
    while (w.state === 'wellSwell' && guard++ < 70) g.update(1 / 60); // 0.9s = 54 frames
    assert(w.state === 'wellHold' && w.wellAmt === 1, `S: the swell resolves into the full-pull hold (${w.state}, wellAmt ${w.wellAmt})`);
    // the room leans: a resting player DRIFTS toward the star...
    p.invuln = 1;
    const px0 = p.x;
    for (let i = 0; i < 3; i++) g.update(1 / 60);
    assert(p.x > px0 + 0.8, `S: the well bends the player — drift toward the star (${(p.x - px0).toFixed(2)}px)`);
    // ...and the well itself NEVER damages (the room does: contact, charge, swarm)
    p.invuln = 0;
    const hp0 = p.hp;
    for (let i = 0; i < 5; i++) g.update(1 / 60);
    assert(p.hp === hp0, 'S: the well does no damage — the room does');
    // the counter: DASHING puts you outside the current — the drift is gone,
    // a full dash away from the star with nothing fighting back
    const px1 = p.x;
    p.dashActive = true; p.dashT = 0.5; p.dashDir = { x: -1, y: 0 }; // away (the star is at +x)
    g.update(1 / 60);
    assert(p.x < px1 - 4, `S: dash breaks the pull — moving away at dash speed unopposed (${(p.x - px1).toFixed(1)}px)`);
    p.dashActive = false; p.dashT = 0;
    // b59.139 (device: "it should cover full arena" — "I stood still and
    // it did nothing"): the old fixed 460 circle left the far side of the
    // ~493-wide arena OUTSIDE the well entirely. The reach is now the
    // room — 2× the arena radius, rim-to-rim from wherever the star is.
    // A stand near the far rim must still drag (with the old circle the
    // same stand took zero pull).
    {
      const arenaSave = g.arena;
      g.arena = { x: w.x, y: w.y, r: 493, t: 0 }; // the phone's arena, centred on the star
      p.x = w.x + 470; p.y = w.y; // just inside the far rim (rim is 493-14)
      const px2 = p.x;
      for (let i = 0; i < 3; i++) g.update(1 / 60);
      assert(p.x < px2 - 0.5, `S: the well covers the FULL ARENA — a far-rim stand still drags toward the star (${(p.x - px2).toFixed(2)}px)`);
      g.arena = arenaSave;
    }
    // the WITNESS: the room leans too — a mote past the star drifts toward
    // the well (magnet parked for the block: the test is about the well,
    // not XP). b59.166 (player, device: "it shouldn't suck the wardens own
    // projectiles or attacks"): the Warden's OWN shot is the counter-witness
    // now — it flies straight; the well must not drag its caster's teeth.
    const magnetSave = p.stats.magnet; p.stats.magnet = 0;
    const m = makeMote(w.x + 130, p.y, 1);
    m.vx = 0; m.vy = 0; m.locked = false;
    g.motes.push(m);
    const sp = makeEProj(w.x + 130, p.y, 0, { speed: 150, dmg: 1, radius: 7, life: 3, color: '#ff8a8a', boss: true });
    g.enemyProjectiles.push(sp);
    g.update(1 / 60);
    assert(m.vx < 0, `S: the room is WITNESSED — the mote leans toward the star (vx ${m.vx.toFixed(2)})`);
    assert(sp.vx === 150, `S: b59.166 — the Warden's own shot is NOT sucked (vx ${sp.vx.toFixed(1)}, still 150)`);
    p.stats.magnet = magnetSave;
    // the implosion: the hold runs out, the star snaps back, the fight exhales
    guard = 0;
    while (w.state !== 'chase' && guard++ < 250) g.update(1 / 60);
    assert(w.state === 'chase' && w.wellAmt === 0, `S: the collapse snaps the star back and returns to the hunt (${w.state}, wellAmt ${w.wellAmt})`);
    // b59.139 (device: "just not start the moves cooldown till it stops"):
    // the 9s arms when the pull STOPS — the fight has just exhaled, so the
    // full cooldown is on the clock now (the cast no longer pre-burns it).
    assert(w.cds && w.cds.well > 8, `S: the well's cooldown arms on the STOP (cds.well ${w.cds && w.cds.well.toFixed(1)}s, fresh)`);
  }
  // b59.67 (device redesign): the Great White's THE SHARK CIRCLES —
  // the verb `ball` (phase 1+). THE BALL CLOSES is gone (the sardine
  // wall + the 1.2× compression): the shark STANDS STILL (the tell —
  // a large red ring at the lap radius around the locked centre,
  // render.js), then takes a QUICK SWIM around the ring. The BODY is
  // the whole threat (standard Warden contact); the middle and outside
  // are both clean — that's the test.
  g.theme = 'ocean';
  assert(!gate('ocean', 0, 'ball'), 'S: the ball is never in the phase-0 read');
  assert(gate('ocean', 1, 'ball') && gate('ocean', 2, 'ball'), 'S: the Great White owns the ball from phase 1');
  assert(!gate('space', 3, 'ball') && !gate('myth', 3, 'ball'), 'S: acts are world-owned — no other world gets the ball');
  {
    const b = CFG.warden.acts.ball;
    // the earlier blocks' furniture (Wardens, the myth's sentinels, every
    // stray mob) doesn't chase into this test — the asserts are exact
    recentre();
    for (const e of g.enemies) e.dead = true;
    const w = makeEnemy('warden', p.x + 400, p.y, 1);
    w.maxHp = 1e9; w.hp = 1e9; w.phase = 1;
    // b59.67 fairness invariant: the lap keeps the MIDDLE clean — a
    // player standing at the locked centre is clear of the shark's body
    // by a wide margin ("stay perfectly in the middle and you'll also
    // be ok")
    assert(b.ringR - w.radius - p.radius > 100,
      `S: the fairness invariant — the lap clears the middle: ${b.ringR} − ${w.radius} (warden body) − ${p.radius} (player) = ${(b.ringR - w.radius - p.radius).toFixed(0)}px of air`);
    // the stand is the tell: the shark FREEZES (no drift, no throw) and
    // the centre locks on the player's spot (a drifting centre would
    // make the drawn ring a lie)
    w.state = 'ballStand'; w.stateT = b.stand;
    w.loopT = 0; w.loopAng0 = Math.atan2(w.y - p.y, w.x - p.x);
    w.loopR0 = Math.hypot(w.x - p.x, w.y - p.y);
    w.ballX = p.x; w.ballY = p.y;
    g.enemies.push(w);
    const fx = w.x, fy = w.y;
    g.update(1 / 60);
    assert(w.state === 'ballStand' && Math.hypot(w.x - fx, w.y - fy) === 0,
      `S: the stand is the tell — the shark is perfectly still (${w.state}, moved ${Math.hypot(w.x - fx, w.y - fy).toFixed(2)}px)`);
    assert(w.ballX === p.x && w.ballY === p.y, "S: the centre locks on the player spot and never re-centers");
    // the middle answer: a player who stands in the middle takes NOTHING —
    // no compression anymore, and the lap is ringR out (the only mouth is
    // the shark's body, and it never reaches the centre)
    p.invuln = 0; p.hurtChain = 0;
    const hpMid = p.hp;
    let guard = 0, angPrev = null, angWalk = 0;
    while (w.state !== 'chase' && guard++ < 200) {
      if (w.state === 'ballSwim') {
        const a = Math.atan2(w.y - w.ballY, w.x - w.ballX);
        if (angPrev !== null) {
          let d = a - angPrev;
          if (d < -Math.PI) d += 2 * Math.PI; // the lap wraps past ±π
          angWalk += d;
        }
        angPrev = a;
      }
      g.update(1 / 60);
    }
    assert(w.state === 'chase', `S: the swim completes and the verb pool resumes (${w.state})`);
    assert(p.hp === hpMid, 'S: the middle is clean — a player standing at the locked centre is never touched by the lap');
    assert(angWalk > Math.PI, `S: the swim is a real LAP — the shark walked ${(angWalk / Math.PI).toFixed(2)}π about the centre (not a twitch)`);
    assert(Math.abs(Math.hypot(w.x - w.ballX, w.y - w.ballY) - b.ringR) < 40,
      `S: the swim ends ON the lap line the ring drew (${Math.hypot(w.x - w.ballX, w.y - w.ballY).toFixed(0)} vs ${b.ringR} — the tell is the truth)`);
    // the ring's line bites: a player ON the ring, at a bearing the lap
    // passes, takes exactly ONE body hit — the shark is the whole threat
    const C = { x: p.x + 500, y: p.y }; // a fresh locked centre, clear of the last furniture
    const w2 = makeEnemy('warden', C.x + 400, C.y, 1); // bearing 0, 400 out: eases in to the lap
    w2.maxHp = 1e9; w2.hp = 1e9; w2.phase = 1;
    w2.state = 'ballStand'; w2.stateT = b.stand;
    w2.loopT = 0; w2.loopAng0 = 0;
    w2.loopR0 = 400;
    w2.ballX = C.x; w2.ballY = C.y;
    g.enemies.push(w2);
    const ap = 1.5; // the bearing the lap passes (1.5 / 1.9π ≈ 25% into the swim)
    p.x = C.x + Math.cos(ap) * b.ringR;
    p.y = C.y + Math.sin(ap) * b.ringR; // ON the lap line, where the shark will be
    p.invuln = 0; p.hurtChain = 0;
    const hpRing = p.hp;
    guard = 0;
    while (w2.state !== 'chase' && guard++ < 200) g.update(1 / 60);
    assert(w2.state === 'chase', `S: the second lap completes (${w2.state})`);
    const dRing = hpRing - p.hp;
    assert(Math.abs(dRing - w2.dmg) < 1,
      `S: the ring's line bites — a player on it takes exactly ONE body hit (${dRing.toFixed(1)} vs ${w2.dmg}), nothing more`);
    // a Warden killed mid-swim: the drone ends, the sim keeps running
    const w3 = makeEnemy('warden', C.x + 400, C.y, 1);
    w3.maxHp = 1e9; w3.hp = 1e9; w3.phase = 1;
    w3.state = 'ballSwim'; w3.stateT = 0.5;
    w3.loopT = 0.5; w3.loopAng0 = 0; w3.loopR0 = b.ringR;
    w3.ballX = C.x; w3.ballY = C.y;
    g.enemies.push(w3);
    g.update(1 / 60);
    w3.hp = 0;
    g.damageEnemy(w3, 1); // the kill
    g.update(1 / 60);
    assert(!g.enemies.some((e) => e.boss && (e.state === 'ballStand' || e.state === 'ballSwim')),
      'S: a Warden killed mid-swim — no stale ball states, the sim keeps running');
  }
  // b59.27: the Foundry's THE FOUNDRY SLAMS — the new verb `stomp`
  // (phase 1+). b59.78 (device: the stomp was wearing the shockwave's
  // red ring, and its dark-line tell was invisible on the phone): the
  // delivery ring is GONE (the red wave is the shock verb's alone),
  // the CRACK is the VERB — a jagged tear at the locked stomp point
  // that stays `life` seconds as INERT spectacle + rail (the line
  // itself deals no damage; the ember seam, the default crack, keeps
  // the burn) — and the FOUNDRY PLACES three saws on the line from
  // its own landing point: each rides it back and forth until the
  // crack cools, 0.8× the boss's contact number at placement.
  g.theme = 'mecha';
  assert(!gate('mecha', 0, 'stomp'), 'S: the stomp is never in the phase-0 read');
  assert(gate('mecha', 1, 'stomp') && gate('mecha', 2, 'stomp'), 'S: the Foundry owns the stomp from phase 1');
  assert(!gate('ocean', 3, 'stomp') && !gate('space', 3, 'stomp'), 'S: acts are world-owned — no other world gets the stomp');
  {
    const s = CFG.warden.acts.stomp;
    // the fairness invariant: the windup's escape distance clears the
    // band 4× over — see the ghost line on frame 1, be off it by impact
    assert(s.lift * CFG.player.speed >= 4 * s.band,
      `S: the fairness invariant — windup escape (${(s.lift * CFG.player.speed).toFixed(0)}px) ≥ 4× the band (${4 * s.band}px)`);
    // the earlier blocks' furniture doesn't hunt into this test
    recentre();
    for (const e of g.enemies) e.dead = true;
    g.enemyProjectiles = []; // b59.157 (QA flake): a stray Warden projectile (e.g. a spore blob) left in flight by an earlier sub-block can land on the standing player and fake a bite — the lift must test the ghost alone
    g.cracks = []; g.shockwave = null;
    p.invuln = 0; p.hurtChain = 0;
    // 1. the aim-lock + the telegraph lead: the stomp point snapshots at
    //    windup start (never re-centers), and no crack exists — nothing
    //    can burn — for the WHOLE lift, even with the player on the line
    const px0 = p.x, py0 = p.y;
    const w = makeEnemy('warden', px0 + 300, py0, 1);
    w.maxHp = 1e9; w.hp = 1e9; w.phase = 1;
    w.state = 'stompLift'; w.stateT = s.lift;
    w.stompX = px0; w.stompY = py0; w.stompAng = 0; w.stompJag = g.crackJag();
    g.enemies.push(w);
    const hpLift = p.hp;
    p.x = px0 + 250; p.y = py0 + 250; // the player MOVES — the point must not follow
    // 120, not 70: the ball block's mid-ball kill left ~0.28s of boss-kill
    // hitstop on the clock (the sim is frozen while it counts down), which
    // eats 17 of the frames before the lift's 54 sim-frames can complete
    let guard = 0;
    while (w.state === 'stompLift' && guard++ < 120) {
      assert(g.cracks.length === 0, 'S: no crack before impact — the ghost is draw-only, nothing can burn');
      // b59.157 (QA flake): the lift loop is a live ~2s sim. Cull the ambient
      // field AND any in-flight Warden projectiles every frame, so the only
      // furniture that can reach the standing player is the stomp Warden itself
      // (which stays ≥250px off its own locked point). A stray mote or a spore
      // blob left over from an earlier sub-block would otherwise fake a bite
      // and flake `p.hp === hpLift`. The stomp Warden is the boss — keep it.
      for (const e of g.enemies) if (!e.boss) e.dead = true;
      for (const pp of g.enemyProjectiles) pp.dead = true;
      g.update(1 / 60);
    }
    assert(w.stompX === px0 && w.stompY === py0, 'S: the stomp point locks at windup start — it never re-centers');
    assert(w.state === 'stompLand', `S: the mass lands and the crack fires (${w.state})`);
    assert(g.cracks.length === 1 && Math.hypot(g.cracks[0].x - px0, g.cracks[0].y - py0) < 1, 'S: the crack lands exactly at the locked stomp point');
    assert(g.shockwave === null, 'S: b59.78 — no delivery ring: the red wave belongs to the shock verb alone');
    assert(p.hp === hpLift, 'S: the lift costs a standing player nothing — the ghost is a warning, not a threat');
    // 2. the DEFAULT crack (the ember seam's) still burns at the
    //    STANDARD contact number (mote's dmg), on the standard
    //    cadence — b59.78 took the burn off the stomp's crack only
    //    (burn: false)
    for (const e of g.enemies) e.dead = true;
    g.cracks = []; g.shockwave = null;
    p.invuln = 0; p.hurtChain = 0;
    g.addCrack(p.x, p.y, 0, g.crackJag()); // a fresh crack under the player, no Warden, no ring
    const hpC = p.hp;
    // b59.27 (QA N2): a floor that bites like a BODY — a live mote rides
    // depthScale.dmg at contact, so the crack does too
    const crackDmg = CFG.creatures.mote.dmg * g.depthScale.dmg;
    g.update(1 / 60);
    assert(Math.abs(p.hp - (hpC - crackDmg)) < 0.05, `S: the crack burns at the standard contact number (${(hpC - p.hp).toFixed(2)} vs ${crackDmg.toFixed(2)}) — the same as touching a mote, at this depth`);
    let ticks = 1, guard2 = 0;
    while (guard2++ < 150) { g.update(1 / 60); if (p.hp < hpC - crackDmg - 0.5) { ticks++; break; } }
    assert(ticks >= 2, 'S: the crack ticks on a cadence (the 0.6s guard + i-frames), not every frame');
    // 2b. b59.78: the STOMP's crack is inert — standing on the hot tear
    //     burns nothing (the saws are the teeth now)
    for (const e of g.enemies) e.dead = true;
    g.cracks = []; g.shockwave = null;
    p.invuln = 0; p.hurtChain = 0;
    g.addCrack(p.x, p.y, 0, g.crackJag(), false, { burn: false });
    const hpInert = p.hp;
    guard = 0;
    while (guard++ < 90) g.update(1 / 60); // 1.5s standing on the tear
    assert(p.hp === hpInert, 'S: b59.78 — the stomp crack is inert: the line itself deals no damage');
    // 3. b59.78: the PLACED SAWS — three of them, off the Warden's own
    //    landing point (the crack's centre) at the interval, riding the
    //    line; a player ON the line is crossed and takes 0.8× the
    //    boss's contact number (snapshotted at placement). The Warden
    //    starts 300px ABOVE the line so its lift path never crosses the
    //    test player, and the first saw (dir +1) passes the player
    //    100px down-range ~0.11s after its own placement — well before
    //    the landed Warden can reach them, so the bite is unambiguous.
    for (const e of g.enemies) e.dead = true;
    g.cracks = []; g.shockwave = null;
    p.invuln = 0; p.hurtChain = 0;
    const sx0 = p.x + 200, sy0 = p.y;
    p.x = sx0 + 100; p.y = sy0; // ON the line, 100px down-range
    const w3 = makeEnemy('warden', sx0 + 300, sy0 - 300, 1);
    w3.maxHp = 1e9; w3.hp = 1e9; w3.phase = 1;
    w3.state = 'stompLift'; w3.stateT = s.lift;
    w3.stompX = sx0; w3.stompY = sy0; w3.stompAng = 0; w3.stompJag = g.crackJag();
    g.enemies.push(w3);
    const sawBudget = CFG.warden.acts.stomp.saws.dmgMul * w3.dmg; // 0.8× the boss's contact, at placement
    // b59.139 (device: "the buzz saws are still way too small, make them
    // close to the size of the warden"): the saw body is ≥ 75% of the
    // Warden's own radius (r 28 → 34 vs the Warden's 40) — one number
    // feeds the draw AND the hit, so the teeth and the bite match.
    assert(CFG.warden.acts.stomp.saws.r >= CFG.creatures.warden.radius * 0.75,
      `S: the buzzsaw is close to the Warden's own size (r ${CFG.warden.acts.stomp.saws.r} vs ${CFG.creatures.warden.radius})`);
    const hpSaw = p.hp;
    guard = 0;
    while (p.hp >= hpSaw && guard++ < 900) g.update(1 / 60);
    assert(p.hp < hpSaw, 'S: b59.78 — a placed saw bites on crossing (the ring is gone — this is the stomp threat now)');
    assert(Math.abs((hpSaw - p.hp) - sawBudget) < 0.05, `S: b59.78 — the saw deals 0.8× the boss's contact (${(hpSaw - p.hp).toFixed(2)} vs ${sawBudget.toFixed(2)})`);
    assert(g.shockwave === null, 'S: b59.78 — the slam throws no ring at all');
    // 4. the Warden is immune to its own crack — the floor answers to
    //    the Foundry (it stands on its own fracture the whole aftermath)
    for (const e of g.enemies) e.dead = true;
    g.cracks = []; g.shockwave = null;
    const w4 = makeEnemy('warden', p.x + 100, p.y, 1);
    w4.maxHp = 1e9; w4.hp = 1e9; w4.phase = 1;
    g.enemies.push(w4);
    g.addCrack(p.x + 100, p.y, 0.7, g.crackJag()); // straight under the Warden
    g.update(1 / 60); g.update(1 / 60);
    assert(w4.hp === 1e9, 'S: the Warden is immune to its own crack and crosses it free');
    // 5. never a grid: at most maxLive hot cracks at once — a third
    //    stomp seals the oldest early (the cap makes a grid impossible,
    //    not merely unlikely)
    g.cracks = [];
    g.addCrack(px0, py0, 0, g.crackJag());
    g.addCrack(px0, py0, 1.2, g.crackJag());
    g.addCrack(px0, py0, 2.4, g.crackJag());
    const hot = g.cracks.filter((c) => c.age < c.life).length;
    assert(hot <= s.maxLive, `S: never a grid — at most ${s.maxLive} hot cracks coexist (got ${hot})`);
    // 6. no parallel: the stomp's angle re-rolls until it clears every
    //    live crack by ≥ minAngle — scripted rng, so deterministic
    const lineDiff = (a, b) => { let d = Math.abs(a - b) % Math.PI; if (d > Math.PI / 2) d = Math.PI - d; return d; };
    g.cracks = [{ x: px0, y: py0, ang: 0, jag: [], age: 1, life: s.life, cool: s.cool, band: s.band, dmg: CFG.creatures.mote.dmg, contactCd: 0 }];
    let seq = [0.05, 0.5]; // 0.05·π ≈ 0.16rad → parallel to the live crack (re-roll); 0.5·π = 90° → clear
    const aPick = stompAngle(g, () => seq.shift());
    assert(seq.length === 0 && lineDiff(aPick, 0) >= s.minAngle, `S: no parallel — the rolled angle re-rolls until it clears every live crack (${aPick.toFixed(2)}rad vs 0, min ${s.minAngle})`);
    // 7. decay and restoration: the crack cools and is gone after
    //    life + cool — no residual geometry, the floor is floor again
    //    (the subtest-4 Warden is cleared: a live Foundry would chase
    //    through the 9s decay window and stomp its own cracks in)
    for (const e of g.enemies) e.dead = true;
    g.cracks = [{ x: px0, y: py0, ang: 0.5, jag: g.crackJag(), age: 0, life: s.life, cool: s.cool, band: s.band, dmg: CFG.creatures.mote.dmg, contactCd: 0 }];
    guard = 0;
    while (g.cracks.length && guard++ < (s.life + s.cool) * 60 + 30) g.update(1 / 60);
    assert(g.cracks.length === 0, `S: the crack seals after life + cool (${(s.life + s.cool).toFixed(1)}s) — no residual geometry`);
    // 8. the mid-lift kill: gravity doesn't care — the mass still lands
    //    (b59.78: nothing fires — the ring is gone), but the crack
    //    seals immediately (life 0: no author left to keep it hot, or
    //    to place its saws). Free spectacle, no free hazard.
    for (const e of g.enemies) e.dead = true;
    g.cracks = []; g.shockwave = null;
    const w5 = makeEnemy('warden', px0 + 300, py0 + 400, 1);
    w5.maxHp = 100; w5.hp = 100; w5.phase = 1;
    w5.state = 'stompLift'; w5.stateT = s.lift;
    w5.stompX = px0; w5.stompY = py0; w5.stompAng = 0.8; w5.stompJag = g.crackJag();
    g.enemies.push(w5);
    p.x = px0 + 420; p.y = py0 + 420; // far from the stomp point
    g.damageEnemy(w5, 1e9); // killed in the air
    g.update(1 / 60);
    assert(g.shockwave === null, 'S: b59.78 — killed in the air: the mass still lands, but nothing fires');
    assert(g.cracks.length === 1 && g.cracks[0].life === 0 && g.cracks[0].saws === null, "S: the killed Warden's crack seals immediately (life 0) and carries no saws (no author to place them)");
    guard = 0;
    while (g.cracks.length && guard++ < 120) g.update(1 / 60);
    assert(g.cracks.length === 0, 'S: the killed Warden\'s crack is gone after its short cool');
    // 9. the descent (QA MINOR-1): the crack is this room's floor — the
    //    tear (and its hiss) ends with the room, it never burns the next
    //    world. A hot crack lives 8.9s: longer than the walk to the gate,
    //    so a last-moment stomp WOULD carry over without this.
    g.cracks = [{ x: px0, y: py0, ang: 0.5, jag: g.crackJag(), age: 0, life: s.life, cool: s.cool, band: s.band, dmg: CFG.creatures.mote.dmg, contactCd: 0, hissStop: () => {} }];
    g.descendPortal({ theme: 'ocean' });
    assert(g.cracks.length === 0, 'S: the descent takes the floor with it — no crack burns the next world');
  }
  checkState(g);

  // --- b59.28 (FE theme-act completion): the campaign's 13 remaining
  //     Warden acts. Same contract as the six above: a gate assert (its
  //     phase, never phase 0, world-owned) + a forced-state assert (the act
  //     actually does what it claims).
  const { g: gb } = makeGame();
  gb.start();
  const pb = gb.player;
  pb.maxHp = 1e6; pb.hp = 1e6; pb.stats.damage = 0; pb.stats.presence = 0; pb.stats.overload = 0; pb.xpNext = 1e9;
  const gateB = (theme, phase, verb, twist) => {
    gb.theme = theme;
    return actAvailable(gb, { phase, kind: 'warden' }, verb, twist);
  };
  const boss = (x, y, phase = 0) => {
    const w = makeEnemy('warden', x, y, 1);
    w.maxHp = 1e9; w.hp = 1e9; w.phase = phase;
    gb.enemies.push(w);
    return w;
  };

  // b59.38: the eleven b59.28 TWISTS (embertrail / frost / darkspawn /
  // splash / vortex / bloom / statues / scoop / double / thrust / fission)
  // are REPLACED — the player's "too subtle (the same move with a different
  // look)" call. Each of those worlds now owns a NAMED signature verb with
  // its own state and shape; Case X pins the twelve signatures (gates +
  // forced-state damage) and the signature-lead system.

  // starlight — the Pulsar Sheds Its Stars: marked tells, a fall, an AoE.
  assert(!gateB('starlight', 0, 'meteor') && gateB('starlight', 1, 'meteor'), 'S: the meteor from phase 1, never at 0');
  {
    // a FRESH game: the shared gb has been running through the whole case,
    // and its director has seeded mobs that would reach the sitting player
    // mid-storm and muddle the damage read (contact ≠ meteor).
    const { g: gmx } = makeGame();
    gmx.start();
    const pm = gmx.player;
    pm.maxHp = 1e6; pm.hp = 1e6; pm.stats.damage = 0; pm.stats.presence = 0; pm.stats.overload = 0; pm.xpNext = 1e9;
    const px0 = pm.x, py0 = pm.y;
    const w = makeEnemy('warden', px0 + 500, py0, 1);
    w.maxHp = 1e9; w.hp = 1e9; w.phase = 1;
    gmx.enemies.push(w);
    const mt = CFG.warden.acts.meteor;
    w.state = 'meteor';
    w.stateT = (mt.n - 1) * 0.25 + mt.tele + mt.fall + 0.3;
    w.meteorT = 0;
    w.meteorHitSnd = false;
    w.meteors = [];
    for (let i = 0; i < mt.n; i++) {
      if (i === 0) w.meteors.push({ x: px0, y: py0, t0: 0, falling: false, landed: false }); // mark 0 ON the player
      else { const a = (i / (mt.n - 1)) * Math.PI * 2; w.meteors.push({ x: px0 + Math.cos(a) * 260, y: py0 + Math.sin(a) * 260, t0: i * 0.25, falling: false, landed: false }); }
    }
    const hp0 = pm.hp;
    let guard = 0;
    while (w.state !== 'chase' && guard++ < 160) gmx.update(1 / 60);
    const dmg = hp0 - pm.hp;
    assert(Math.abs(dmg - w.dmg * mt.dmgMul) < 1, `S: meteor — standing on the mark takes the star (${dmg.toFixed(1)} = tier × ${mt.dmgMul})`);
    assert(w.state === 'chase' && w.meteors === null, 'S: meteor — all stars land, the state clears');
  }

  // circuit — the Corrupt Core Overclocks: windup → frenzy → cool.
  assert(!gateB('circuit', 0, 'overclock') && gateB('circuit', 1, 'overclock'), 'S: the overclock from phase 1, never at 0');
  {
    gb.theme = 'circuit';
    gb.enemies.length = 0;
    const w = boss(pb.x + 400, pb.y, 1);
    w.state = 'ocWindup'; w.stateT = CFG.warden.acts.overclock.windup;
    let guard = 0;
    while (w.state === 'ocWindup' && guard++ < 70) gb.update(1 / 60);
    assert(w.frenzyT > CFG.warden.acts.overclock.dur - 0.1 && w.frenzyT <= CFG.warden.acts.overclock.dur,
      `S: overclock — the windup arms the frenzy (frenzyT ${w.frenzyT.toFixed(2)})`);
    w.frenzyT = 0.001;
    gb.update(1 / 60);
    assert(w.state === 'ocCooldown', `S: overclock — the burnout is the cool (state ${w.state})`);
    guard = 0;
    while (w.state === 'ocCooldown' && guard++ < 90) gb.update(1 / 60);
    assert(w.state === 'chase', 'S: overclock — the cool ends back in the hunt');
  }

  // b59.38: the bloom / double / thrust / fission blocks are gone with the
  // twists — the garden's NEST, the numbers' CHALK CIRCLE, the desert's
  // TAIL WHIP and the microbe's CARRIER are pinned in Case X.

  // swamp — the Heron Drops the Bog-Spore: a slow lob that puffs, bursts, and splits darts.
  assert(!gateB('swamp', 0, 'spore') && gateB('swamp', 1, 'spore'), 'S: the spore bomb from phase 1, never at 0');
  {
    // A FRESH game (the meteor precedent above): on the shared gb the
    // director re-seeds mobs mid-flight, and one spawned near the sitting
    // player muddles the "read the lock = safe" read (contact ≠ burst) —
    // the one-run flake the b59.135 pass caught.
    const { g: gsp } = makeGame();
    gsp.start();
    const ps = gsp.player;
    ps.maxHp = 1e6; ps.hp = 1e6; ps.stats.damage = 0; ps.stats.presence = 0; ps.stats.overload = 0; ps.xpNext = 1e9;
    gsp.theme = 'swamp';
    const w = makeEnemy('warden', ps.x + 200, ps.y - 200, 1);
    w.maxHp = 1e9; w.hp = 1e9; w.phase = 1;
    gsp.enemies.push(w);
    w.state = 'sporeWind'; w.stateT = CFG.warden.acts.spore.windup;
    w.sporeX = ps.x + 320; w.sporeY = ps.y; // the aim-lock: far from the player — safe to watch
    let guard = 0;
    while (w.state === 'sporeWind' && guard++ < 70) gsp.update(1 / 60);
    assert(gsp.enemyProjectiles.some((p) => p.spore), 'S: spore — the windup lobs the blob');
    const hp0 = ps.hp;
    guard = 0;
    while (gsp.enemyProjectiles.some((p) => p.spore) && guard++ < 150) {
      // b59.144 (flake fix): cull the AMBIENT swarm during the flight — a
      // swamp dart (the fastest mob, 172 px/s) can cross the room and touch
      // the sitting player inside the ~150-frame window, and "read the lock
      // is safe" is about the PUFF, not the swarm. The burst darts don't
      // exist yet (they spawn on landing — the frame this loop exits), so the
      // count assertion below still sees all of them.
      for (let i = gsp.enemies.length - 1; i >= 0; i--) if (!gsp.enemies[i].boss) gsp.enemies.splice(i, 1);
      gsp.update(1 / 60);
    }
    // the darts come OUT OF THE MUD at the lock point — a position filter
    // keeps the count exact even if the director drops a dart on the far
    // side of the room mid-flight.
    const burstX = ps.x + 320, burstY = ps.y;
    const burstDarts = gsp.enemies.filter((e) => !e.boss && e.kind === 'dart' && Math.hypot(e.x - burstX, e.y - burstY) < 120);
    assert(burstDarts.length === CFG.warden.acts.spore.darts, `S: spore — the puff splits ${CFG.warden.acts.spore.darts} darts out of the mud (${burstDarts.length})`);
    assert(ps.hp === hp0, 'S: spore — the burst is local: a player who read the lock is safe');
  }

  // crystal — the Geode Raises the Facet Ward: a dps-down window that breaks early, then releases.
  assert(!gateB('crystal', 0, 'aegis') && !gateB('crystal', 1, 'aegis') && gateB('crystal', 2, 'aegis'), 'S: the aegis from phase 2, never at 0/1');
  {
    // a FRESH game: the shared gb has banked enough glow to ride OVERDRIVE,
    // which would scale the test's flat 50-damage hit (dmg × overdriveDmgMul)
    // and muddle the exact ward/body split read.
    const { g: gcy } = makeGame();
    gcy.start();
    const py2 = gcy.player;
    py2.maxHp = 1e6; py2.hp = 1e6; py2.stats.damage = 0; py2.stats.presence = 0; py2.stats.overload = 0; py2.xpNext = 1e9;
    gcy.theme = 'crystal';
    gcy.enemies.length = 0; gcy.enemyProjectiles.length = 0;
    const w = makeEnemy('warden', py2.x + 400, py2.y, 2);
    w.maxHp = 1e9; w.hp = 1e9; w.phase = 2;
    gcy.enemies.push(w);
    w.state = 'aeWindup'; w.stateT = CFG.warden.acts.aegis.windup;
    let guard = 0;
    while (w.state === 'aeWindup' && guard++ < 50) gcy.update(1 / 60);
    assert(w.state === 'aegis' && Math.abs(w.aegisT - CFG.warden.acts.aegis.dur) < 0.2 && w.aegisHp === CFG.warden.acts.aegis.hp,
      `S: aegis — the ward assembles (aegisT ${w.aegisT.toFixed(2)}, hp ${w.aegisHp})`);
    // The run starts at full glow (100 ≥ overdriveAt 60), so OVERDRIVE is on
    // from frame one and would scale the flat 50. Pin it off: this assert
    // measures the ward/body split, not the overdrive multiplier.
    gcy.glow = 0; gcy.overdrive = false;
    const hp0 = w.hp;
    gcy.damageEnemy(w, 50);
    assert(w.aegisHp === CFG.warden.acts.aegis.hp - 50 && Math.abs((hp0 - w.hp) - 50 * CFG.warden.acts.aegis.dmgMul) < 0.01,
      `S: aegis — hits count FULL against the ward, the body takes ${CFG.warden.acts.aegis.dmgMul}×`);
    gcy.damageEnemy(w, 1e5); // the focused burst BREAKS the ward
    guard = 0;
    while (w.state === 'aegis' && guard++ < 10) gcy.update(1 / 60);
    assert(w.state === 'chase' && gcy.enemyProjectiles.length === CFG.warden.acts.aegis.burstN,
      `S: aegis — the break RELEASES the stored light (${gcy.enemyProjectiles.length}-shot radial)`);
  }

  checkState(gb);
  console.log('S theme acts  | the eight surviving named verbs — strike / well / ball / stomp / meteor / overclock / spore / aegis — phase-gated, world-owned, all asserted (the eleven twists are replaced by the b59.38 signatures, Case X)');
}

// --- V: b59.36 device folds — the swarm torus + the Warden's threat dial ----
{
  const { g: gt } = makeGame();
  gt.start();
  const pt = gt.player;
  const A = Math.hypot(gt.viewW, gt.viewH) / (2 * gt.viewScale); // the cell half-side (game.js uses the same)
  // the device asks, pinned: a hard 50 cap and a tighter, dearer Warden.
  assert(CFG.spawn.maxConcurrent === 50, `V: the spawn cap is the device's 50 (${CFG.spawn.maxConcurrent})`);
  // b59.68 → b59.69 (player: the shockwave's answer is DASHING over it — a
  // high-level move): the bite is a clean 0.7×, the ring runs at HALF the
  // original speed (460 → 230) — SLOWER than the walk (290), so you run
  // until the arena wall ends your options, then the dash is the answer
  // (the sweep is sized to the far rim in entities.js, pinned in Case E).
  assert(CFG.warden.chargeTelegraph <= 0.55 && CFG.warden.chargeSpeed >= 560 && CFG.warden.shockwave.telegraph <= 0.55 && CFG.warden.shockwave.dmg === 14 && CFG.warden.shockwave.speed === 230 && CFG.warden.shockwave.speed < CFG.player.speed,
    `V: the Warden's threat dial (charge ${CFG.warden.chargeTelegraph}s @ ${CFG.warden.chargeSpeed}, shock ${CFG.warden.shockwave.telegraph}s / ${CFG.warden.shockwave.dmg} @ ${CFG.warden.shockwave.speed} — half the original speed, under the walk: the wall, not your feet, ends the run)`);
  // b59.114 (audit, FE): THE FRAME-1 TELL FLOOR — a hazard telegraph's
  // primary boundary must be legible from windup frame one. The shared
  // constant the strike band (b59.112) and the shockwave rim (b59.114)
  // both read in render.js — the b59.112 strike's 0.35, pinned so a
  // future "cleanup" that dims the floor is caught here, not on a phone.
  assert(CFG.warden.tellFloor === 0.35, `V: the frame-1 tell floor is the b59.112 strike grammar (0.35 — got ${CFG.warden.tellFloor})`);
  // b59.114 (audit, QA): hygiene pin — every tune.verbs accent key must
  // name a real pool verb (the base trio + the phase zones + anything in
  // the acts table). Would have caught the abyss's dead `phase: 1.5` key
  // at creation (no pool verb is named `phase`, so the accent never read).
  const POOL_VERBS = new Set(['charge', 'radial', 'summon', 'shock', 'sweep', 'field', 'echo', 'seam', 'pursuit', ...Object.keys(CFG.warden.acts)]);
  for (const [name, tw] of Object.entries(CFG.themes.worlds)) {
    for (const k of Object.keys((tw && tw.tune && tw.tune.verbs) || {})) {
      assert(POOL_VERBS.has(k), `V: ${name} accents "${k}" — a real pool verb (a dead accent key is never read)`);
    }
  }
  // b59.116 (player: "the wardens feel a bit too easy"): the HP staircase —
  // d3 ×2, d4 ×3, d5 ×5 (vs the b59.41 table), d1-2 untouched (the
  // learnable gate, b59.15); b59.123 (device: "7 and 8 2× too long"): the
  // ×1.5 top is flattened to ×1.2/depth so fight time goes flat, then the
  // ×1.1 continuation re-anchored off the new d8; b59.131 (device:
  // "wardens at depth 5 and after still maybe 25% too much health"): d5+
  // drops a clean ×0.75 and the continuation re-anchors off the new d8;
  // b59.136 (device: "Wardens beyond 6 feel too easy? 8 was way to easy
  // (like maybe needs 2x at least)"): d1-6 stand, d7 ×1.6 (135k→180k),
  // d8 exactly 2× (162k→324k — the player's number), and the continuation
  // re-anchors off the new d8 (d9+ all double with it); b59.137: the
  // continuation steepens ×1.1 → ×1.15 (the d14 one-shot device read);
  // b59.138 (device: "the 2x is way overboard" — the player PLAYED the
  // 324k): d8 settles at 1.5× (243k), d7 stands; b59.141 (player, on the
  // pre-b59.136 run analysis): the continuation steepens ×1.15 → ×1.2 (the
  // optimized build's Warden-DPS outgrows ×1.15, so d11+ read as one-shots).
  const HP123 = [5000, 10000, 32000, 68000, 93750, 112500, 180000, 243000];
  for (let d = 1; d <= 8; d++)
    assert(wardenHp(d) === HP123[d - 1], `V: the Warden HP staircase — d${d} is ${wardenHp(d)} (want ${HP123[d - 1]})`);
  assert(Math.abs(wardenHp(9) - HP123[7] * CFG.warden.hpGrowth) < 1, 'V: d9 continues the ×1.2 growth from d8 (b59.141: was ×1.15; b59.137 was ×1.1)');
  // b59.163 (player, device on the run-58:23 report: "10 and 11 could have
  // had 2x health, by 17 it was better but maybe 1.5x"): the MEAT TAPER —
  // d10-11 ×2, straight taper to 1.5× at d17, the cap holds to d20. d1-9
  // stay byte-identical (the loop + d9 line above cover them).
  // b60.3 (player, on the 139:15 surfaced run's fight table: d10-20 at
  // 3:43-14:30, "aim for under 4 minutes, d1-9 were fine"): the bump
  // becomes a shape — ×1.40 (d10-11) tapering to ×0.53 (d19-20). Two small
  // dips are BY DESIGN (d11→12 −1.4%, d18→19 −6.5%): the target is a flat
  // fight-time band, not a rising curve.
  const MEAT = { 10: 1.40, 11: 1.40, 12: 1.15, 13: 1.01, 14: 0.96, 15: 0.84, 16: 0.79, 17: 0.75, 18: 0.68, 19: 0.53, 20: 0.53 };
  for (const [d, m] of Object.entries(MEAT)) {
    const base = HP123[7] * Math.pow(CFG.warden.hpGrowth, d - 8);
    assert(Math.abs(wardenHp(+d) - base * m) < 1, `V: b60.3 — d${d} is the base ${base.toFixed(0)} × ${m} = ${(base * m).toFixed(0)} (got ${wardenHp(+d).toFixed(0)})`);
  }
  for (let d = 1; d < 20; d++)
    assert(wardenHp(d + 1) > wardenHp(d) * 0.9, `V: b60.3 — no collapse (d${d} → d${d + 1} fell more than 10%)`);
  // b59.164 (player: "make wardens more dangerous by scaling their time
  // between attacks and move speed, d10 to d20"): the PRESSURE RAMP.
  const p9 = wardenPressure(9), p10 = wardenPressure(10), p20 = wardenPressure(20);
  assert(p9.rest === 1 && p9.speed === 1 && p10.rest === 1 && p10.speed === 1,
    'V: b59.164 — d1-9 stand, d10 is the ramp origin (×1/×1)');
  assert(p20.rest === 0.70 && p20.speed === 1.15, `V: b59.164 — d20 lands rest ×${p20.rest} / speed ×${p20.speed}`);
  let lr = 1.01, ls = 0.99;
  for (let d = 10; d <= 20; d++) {
    const pr = wardenPressure(d);
    assert(pr.rest <= lr, `V: b59.164 — the rest ramp only tightens (d${d} ${pr.rest} > ${lr})`);
    assert(pr.speed >= ls, `V: b59.164 — the speed ramp only climbs (d${d} ${pr.speed} < ${ls})`);
    lr = pr.rest; ls = pr.speed;
  }
  const d20w = CFG.creatures.warden.speed * depthScale(20).speed * wardenPressure(20).speed;
  assert(d20w > 290 && d20w < 300, `V: b59.164 — the d20 Warden chases at ${d20w.toFixed(1)} px/s — at/over the player's 290 walk`);
  for (let i = 0; i < 50; i++) { // restInterval wears the ramp (exported for this pin)
    const r = restInterval(1.0, 0.7);
    assert(r >= 1.1 * 0.7 - 1e-9 && r <= 1.9 * 0.7 + 1e-9, `V: b59.164 — restInterval at ×0.7 stays in the 0.77–1.33 band (${r.toFixed(3)})`);
  }
  // b59.165 (player, on the same run-58:23 read: "the base enemies also
  // have too weak" → the presented taper → "I like the shape, but I think
  // it should be stronger boost"): the SWARM MEAT — every non-boss body
  // runs d10-11 ×2.5, straight taper to a ×2.0 hold at d17-20, applied to
  // the spawn scale (swarmScale = depthScale.hp × meat). d1-9 byte-identical.
  const SM = { 10: 2.5, 11: 2.5, 12: 2.43, 13: 2.36, 14: 2.29, 15: 2.21, 16: 2.14, 17: 2.0, 18: 2.0, 19: 2.0, 20: 2.0 };
  for (let d = 1; d <= 9; d++)
    assert(Math.abs(swarmScale(d) - depthScale(d).hp) < 1e-9, `V: b59.165 — d${d} stands byte-identical (the b59.36 swarm ladder)`);
  for (const [d, m] of Object.entries(SM))
    assert(Math.abs(swarmScale(+d) - depthScale(+d).hp * m) < 1e-9, `V: b59.165 — d${d} swarm scale is ${depthScale(+d).hp}× × ${m} = ${swarmScale(+d).toFixed(2)}×`);
  let sm = 2.51;
  for (let d = 10; d <= 20; d++) {
    assert(swarmScale(d) / depthScale(d).hp <= sm, `V: b59.165 — the swarm meat only tapers down (d${d})`);
    sm = swarmScale(d) / depthScale(d).hp;
  }
  for (const [k, base] of Object.entries({ mote: 16, dart: 9, spitter: 32, husk: 85 }))
    assert(Math.abs(CFG.creatures[k].hp - base) < 1e-9 && Math.abs(swarmScale(10) * base - base * depthScale(10).hp * 2.5) < 1e-9,
      `V: b59.165 — ${k} (base ${base}) runs ${(base * depthScale(10).hp * 2.5).toFixed(0)} HP at d10`);
  assert(CFG.warden.enrage.at === 70 && CFG.warden.enrage.restMul === 0.45 && CFG.warden.enrage.speedMul === 1.15 && CFG.warden.enrage.dmgMul === undefined,
    `V: the enrage dials (70s mark / ×0.45 rest + ×1.15 chase — the b59.124 tempo surge — / the flat dmgMul step is retired, damage mirrors the breakdown)`);
  // b59.116 (player: "move the deep offerings back to just at 5, 10 and 15"):
  // the deep's moment moves off the b59.31 every-4th-kill beat to the
  // descent gates.
  assert(CFG.deep.offerDepths.length === 3 && CFG.deep.offerDepths[0] === 5 && CFG.deep.offerDepths[1] === 10 && CFG.deep.offerDepths[2] === 15,
    `V: the deep speaks when the 5th / 10th / 15th Warden falls (${JSON.stringify(CFG.deep.offerDepths)})`);
  // b59.116 (player: "the xp required per level … always at least by 2"):
  // the per-level increment is floored — xpNext += max(minStep, xpNext×(growth−1)).
  assert(CFG.xp.minStep === 2, `V: the xp increment floor is +2 (minStep ${CFG.xp.minStep})`);
  let xseq = CFG.xp.basePerLevel;
  for (let L = 1; L <= 40; L++) {
    const nx = Math.floor(xseq + Math.max(CFG.xp.minStep, xseq * (CFG.xp.growth - 1)));
    assert(nx - xseq >= CFG.xp.minStep, `V: xp floor — the L${L + 1} step is ${nx - xseq} (>= ${CFG.xp.minStep})`);
    xseq = nx;
  }
  for (const [L, want] of [[2, 8], [5, 14], [10, 24]]) {
    xseq = CFG.xp.basePerLevel;
    for (let i = 1; i < L; i++) xseq = Math.floor(xseq + Math.max(CFG.xp.minStep, xseq * (CFG.xp.growth - 1)));
    assert(xseq === want, `V: xp curve — level ${L} needs ${xseq} (want ${want})`);
  }
  // b59.116 + b59.123: THE ENRAGE, in sim — the fight clock flips the
  // dials at the mark: the flag (rest tightens), NO damage step (the flat
  // ×1.5 is retired), then the MUTUAL RAMP — the Warden's damage climbs on
  // the breakdown's own curve (1 + breakPer10 per 10s over, cap breakCap):
  // its carry through the tier rescale and the shockwave ring's multiplier.
  {
    const { g: ge } = makeGame();
    ge.start();
    const pe = ge.player;
    pe.maxHp = 1e6; pe.hp = 1e6; pe.xpNext = 1e9;
    const we = makeEnemy('warden', pe.x + 100, pe.y, 1);
    we.maxHp = 1e9; we.hp = 1e9; we.state = 'chase'; we.stateT = 5;
    we.baseDmg = we.dmg; we.baseSpeed = we.speed; // the raw fixture lacks spawnWarden's captured base
    we.phase = 0; // spawnWarden's phase spine (the raw fixture lacks it) — the shift needs a floor to step up from
    ge.enemies.push(we);
    const d0 = we.dmg;
    const ramp = (t) => Math.min(CFG.warden.enrage.breakCap, 1 + CFG.warden.enrage.breakPer10 * Math.max(0, t - CFG.warden.enrage.at) / 10);
    we.fightT = CFG.warden.enrage.at - 0.02;
    ge.update(1 / 60); ge.update(1 / 60);
    assert(we.enraged === true, `V: enrage — the 70s mark flips the flag (fightT ${we.fightT.toFixed(3)})`);
    assert(Math.abs(we.dmg - d0 * ramp(we.fightT)) < 0.001, `V: the mirror — NO damage step at the mark (dmg ${we.dmg.toFixed(3)} ≈ ${d0})`);
    // a phase shift AFTER the mark rescales off the base AND carries the
    // current mirror value (still ≈×1.0 here — the ramp has barely started)
    we.phaseThs = [0.5];
    ge.damageEnemy(we, 0.51 * we.maxHp);
    assert(we.phase === 1 && Math.abs(we.dmg - we.baseDmg * 1.0 * ramp(we.fightT)) < 0.001,
      `V: the mirror — the tier rescale carries the multiplier (dmg ${we.dmg})`);
    // the climb: 20s over the mark the Warden hits +30% — the same curve it takes
    we.fightT = CFG.warden.enrage.at + 20;
    ge.hitstop = 0; // the phase shift's 0.1s beat would eat the next 6 frames
    ge.update(1 / 60);
    assert(Math.abs(we.dmg - d0 * ramp(we.fightT)) < 0.001, `V: the mirror — 20s over the mark the Warden hits +${CFG.warden.enrage.breakPer10 * 200}% (${we.dmg.toFixed(2)})`);
    we.fightT = CFG.warden.enrage.at + 200;
    ge.hitstop = 0; // same beat-eating guard
    ge.update(1 / 60);
    assert(Math.abs(we.dmg - d0 * CFG.warden.enrage.breakCap) < 0.001, `V: the mirror caps at ×${CFG.warden.enrage.breakCap} (dmg ${we.dmg.toFixed(2)})`);
    // the shockwave ring carries the multiplier to the hit (game.js reads sw.dmgMul)
    we.state = 'shockwave'; we.stateT = CFG.warden.shockwave.telegraph;
    let guardV = 0;
    while (!ge.shockwave && guardV++ < 90) ge.update(1 / 60);
    assert(ge.shockwave && Math.abs(ge.shockwave.dmgMul - we.enrageMul) < 0.001,
      `V: the mirror — the ring bites with the multiplier (dmgMul ${ge.shockwave ? ge.shockwave.dmgMul : 'n/a'})`);
  }
  // the WHOLE difficulty curve is a pure depth ladder (b59.36 player:
  // "remove the minutes term, just go off depth" — applied to HP only at
  // the time; b59.41 extends the call to ALL dials). Time can't buy enemy
  // HP, speed, damage, or arrival rate anymore — only descending can. A
  // slow player at depth 5 fights depth-5 bodies, at minute 3 or 20.
  for (const dial of ['hp', 'speed', 'dmg', 'rate']) {
    assert(depthScale(10, 999999)[dial] === depthScale(10, 0)[dial],
      `V: ${dial} is depth-only (a 1666-minute run changes nothing — the minutes term is gone)`);
  }
  // the old minutes terms are provably gone: calling with a large `time`
  // arg (still accepted, now ignored) must not move a single dial.
  assert(depthScale(10).hp === 1 + 9 * 0.6 && depthScale(10).speed === 1 + 9 * 0.06 &&
         depthScale(10).dmg === 1 + 9 * 0.2 && depthScale(10).rate === 1 + 9 * 0.5, // b59.77: the spawn step 0.2 → 0.5 (dmg keeps 0.2)
    `V: every dial is a pure depth ladder (hp +0.6, speed +0.06, dmg +0.2, rate +0.2 per depth — the rate's t=0 door baseline, b59.54)`);
  // b59.55 (player: "max dmg warden depth 20 most powerful hits are around
  // 100hp" + "phase should give better moves not increased dmg"): the d20
  // Warden's heaviest verb lands around a bare pool, a plain touch stays
  // under it, and no phase tier touches damage.
  {
    const d20w = CFG.creatures.warden.dmg * depthScale(20).dmg;
    assert(Math.abs(d20w * CFG.warden.acts.sweep.dmgMul - 100) < 10,
      `V: b59.55 — the d20 Warden's heaviest hit (the drop) lands around 100 (${(d20w * CFG.warden.acts.sweep.dmgMul).toFixed(1)})`);
    assert(d20w < 100, `V: b59.55 — a plain d20 Warden touch is under a bare pool (${d20w.toFixed(1)})`);
    assert(CFG.warden.phases.tiers.every((t) => t.dmg === 1),
      'V: b59.55 — phases are moves and tempo, not damage (every tier ×1)');
    // b59.56 (player: "let's aim for 50 max on those"): the swarm's
    // ceiling is the d20 husk — around 50, and the Warden's plain body
    // stays above every swarm number at every depth.
    const swarm = ['mote', 'dart', 'husk', 'spitter'].map((k) => CFG.creatures[k].dmg * depthScale(20).dmg);
    assert(Math.abs(Math.max(...swarm) - 50) < 5, `V: b59.56 — the swarm's d20 ceiling is around 50 (husk ${Math.max(...swarm).toFixed(1)})`);
    const wBody = CFG.creatures.warden.dmg * depthScale(20).dmg;
    assert(swarm.every((d) => d < wBody), `V: b59.56 — a d20 Warden body (${wBody.toFixed(1)}) out-hits every swarm touch`);
  }
  assert(depthScale(1).hp === 1 && Math.abs(depthScale(20).hp - 12.4) < 1e-9,
    `V: the depth ladder is +0.6/depth (d1 ${depthScale(1).hp}×, d10 ${depthScale(10).hp}×, d20 ${depthScale(20).hp}× — was ~12×/~24× with the minutes term)`);
  // b59.54 (player): the rate LERPS within the level — t = depthTimer/90
  // (bossEvery 1: every level ends at the tick, the Warden). The live
  // rate is the ramp: 1 + (depth−1)×0.2 at the door → 1 + depth×0.2 at
  // the Warden mark, and the next level's door is this level's mark —
  // the descent is continuous, no step at the portal.
  {
    const d = gt.depth;
    gt.depthTimer = 0;
    gt.update(1 / 60); // t ≈ 0: just inside the door
    assert(Math.abs(gt.depthScale.rate - (1 + (d - 1) * 0.5)) < 0.5 / 90,
      `V: b59.54 — the rate opens the level at 1 + (depth−1)×0.5 (b59.77) (${gt.depthScale.rate.toFixed(3)})`);
    gt.depthTimer = 89.5;
    gt.update(1 / 60); // t ≈ 0.995: at the Warden mark (no tick: 89.52 < 90)
    assert(Math.abs(gt.depthScale.rate - (1 + d * 0.5)) < 0.5 / 90, // the last frame's ramp drift, scaled to the step (b59.77)
      `V: b59.54 — the rate reaches 1 + depth×0.5 as the Warden comes (${gt.depthScale.rate.toFixed(3)})`);
    assert((1 + (d - 1 + 1) * 0.5) === (1 + d * 0.5),
      'V: b59.54 — the portal handoff is step-free (level d+1 opens where level d ends)');
  }
  // the torus: an enemy lapped PAST the far boundary re-enters on the other
  // side of the cell — a player running away gets the swarm AROUND to
  // in front, never an empty field.
  gt.enemies.length = 0;
  const m1 = makeEnemy('mote', pt.x - A - 40, pt.y, 1);
  gt.enemies.push(m1);
  gt.update(1 / 60);
  const dx1 = m1.x - pt.x;
  assert(dx1 > 0.9 * A && Math.abs(dx1) < A, `V: the torus — a lapped enemy re-enters AHEAD of the runner (offset ${dx1.toFixed(0)} vs ±${A.toFixed(0)})`);
  // the Warden is never wrapped (it owns the arena's room).
  gt.enemies.length = 0;
  const wb = makeEnemy('warden', pt.x - A - 40, pt.y, 1);
  wb.maxHp = 1e9; wb.hp = 1e9;
  gt.enemies.push(wb);
  gt.update(1 / 60);
  assert(wb.x - pt.x < -A * 0.9, `V: the Warden is never wrapped (offset ${(wb.x - pt.x).toFixed(0)})`);
  // the room stays a room: inside the arena the wrap stands down.
  gt.arena = { x: pt.x, y: pt.y, r: 10000, t: 0 };
  gt.enemies.length = 0;
  const m2 = makeEnemy('mote', pt.x - A - 40, pt.y, 1);
  gt.enemies.push(m2);
  gt.update(1 / 60);
  assert(m2.x - pt.x < -A * 0.9, `V: the arena room never wraps (offset ${(m2.x - pt.x).toFixed(0)})`);
  checkState(gt);
  console.log('V device folds | the swarm torus (2-screen wrap, room-exempt, Warden-exempt) + the 50 cap + the Warden threat dial — all asserted');
}

// --- W: b59.37 — the Warden's zones (drop / field / echo) + the
//       rhythm dials (the rest knob + the per-verb cooldowns) -----------
{
  const swc = CFG.warden.acts.sweep, fdc = CFG.warden.acts.field, ecc = CFG.warden.acts.echo;
  assert(swc && fdc && ecc, 'W: the base pool grew three zone verbs (drop / field / echo)');
  assert(fdc.r === 240, 'W: b59.161 — the field zones grew 184 → 240 (device: "too small"); the floor is the enemy');
  assert(fdc.maxSpawn === 450, 'W: b59.161 — the field spread widened 220 → 450 (device: "too clustered")');
  assert(swc.sizeMul === 0.55, 'W: b59.161 — the single sweep disc keeps its size (device: "fine size at the start when it\'s just one")');
  assert(swc.chainFuse > swc.fuse, 'W: b59.161 — the phase-3 chain detonates SLOWER (chainFuse 3.0 > fuse 2.0): a full cross of a chain disc is 2.74s at top speed — the old 2.0s made the wall un-crossable');
  assert(CFG.warden.rest.min > 0 && CFG.warden.rest.min < CFG.warden.rest.max, `W: the rest dial is one knob (CFG.warden.rest ${CFG.warden.rest.min}–${CFG.warden.rest.max}s × tempo)`);
  assert(CFG.warden.cooldowns.sweep > CFG.warden.cooldowns.charge && CFG.warden.cooldowns.field >= CFG.warden.cooldowns.sweep,
    'W: the cooldown dial — the big zones sit out the pool longer than the core verbs');

  // the phase locks, pinned pure (player: "some moves should be locked
  // until certain phases"): the b59.15 contract holds in full — a new
  // move is never in the phase-0 read — and the fight earns each verb
  // on its own phase shift.
  const fake = { theme: 'neon' };
  assert(!wardenVerbPool(fake, { arch: 1, phase: 0 }).sweep, 'W: the phase-0 read is untouched (no new move in the learnable gate)');
  assert(wardenVerbPool(fake, { arch: 1, phase: 1 }).sweep !== undefined, 'W: phase 1 unlocks the sweep (it commits)');
  const p2 = wardenVerbPool(fake, { arch: 1, phase: 2 });
  assert(p2.sweep !== undefined && p2.field !== undefined && p2.echo === undefined, 'W: phase 2 adds the field (it hunts)');
  assert(wardenVerbPool(fake, { arch: 1, phase: 3 }).echo !== undefined, 'W: phase 3 adds the echo (it is desperate)');
  // b59.80: the shockwave's single unlock dial (minPhase, 0-based —
  // "one number per ability that decides when it's done"): 3 = the 4th
  // phase, which only a 4-band Warden (d10+) ever reaches, at 1/4 HP.
  // d1-9 max out at phase 2 or below and never earn it (b59.79's
  // d7-9 desperate-band grant is gone).
  assert(CFG.warden.acts.shock.minPhase === 3 && Math.abs(CFG.warden.acts.shock.weight - 0.20) < 1e-9,
    'W: b59.80 — the shockwave dial is 3 (the 4th phase) at its old 0.20 weight');
  assert(CFG.warden.acts.charge.minPhase === 0 && CFG.warden.acts.radial.minPhase === 0 && CFG.warden.acts.summon.minPhase === 0,
    'W: b59.81 — the base trio wears its dial explicitly (0 = every Warden, full HP)');
  const fakeD = (d) => ({ theme: 'neon', depth: d });
  assert(!wardenVerbPool(fakeD(1), { arch: 1, phase: 0 }).shock, 'W: b59.80 — d1 (one band) never earns the shockwave');
  assert(!wardenVerbPool(fakeD(4), { arch: 2, phase: 1 }).shock, 'W: b59.80 — d4-6 (two bands): no shockwave at any phase');
  assert(!wardenVerbPool(fakeD(7), { arch: 3, phase: 2 }).shock, 'W: b59.80 — d7-9 (three bands) max out at phase 2: never');
  assert(!wardenVerbPool(fakeD(10), { arch: 3, phase: 2 }).shock && wardenVerbPool(fakeD(10), { arch: 3, phase: 3 }).shock !== undefined,
    'W: b59.80 — d10+ (four bands): the shockwave joins at phase 3 (1/4 HP), and only there');
  // the cooldown filter: a cooling verb sits out; a fully-cooling pool
  // clears its cds and rolls full (no frozen boss).
  const pcd = wardenVerbPool(fake, { arch: 1, phase: 3, cds: { sweep: 4 } });
  assert(pcd.sweep === undefined && pcd.echo !== undefined, 'W: a cooling verb sits out of the pool');
  const eAll = { arch: 1, phase: 3, cds: { sweep: 9, field: 9, echo: 9, charge: 9, radial: 9, summon: 9, unravel: 9, seam: 9, pursuit: 9, shock: 9 } }; // b59.38: the neon Warden owns the unravel; b59.41: + the room-verbs (b59.82: minus the heart); b59.80: + the shockwave at phase 3 — the full pool is 10 verbs
  assert(wardenVerbPool(fake, eAll).sweep !== undefined && Object.keys(eAll.cds).length === 0, 'W: a fully-cooling pool clears its cds and rolls full');

  // the drop's fairness invariant (config math, scale-free): the fuse
  // must outrun the walk-out — the disc lands where the player IS, and
  // the worst clear is the center-to-rim walk (half the size).
  const clear = (swc.sizeMul / 2) * 900 / CFG.player.speed;
  assert(swc.fuse > clear + 0.5, `W: the drop's fuse (${swc.fuse.toFixed(2)}s) beats the walk-out (${clear.toFixed(2)}s) with >0.5s margin`);

  const { g } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6; p.stats.damage = 0; p.stats.presence = 0; p.stats.overload = 0; p.xpNext = 1e9;
  const ax = p.x, ay = p.y;
  g.arena = { x: ax, y: ay, r: 900, t: 0 };
  const ster = () => { for (const e of g.enemies) if (!e.boss) e.dead = true; }; // the asserts are about the verb, not the swarm

  // --- the drop: lands under your feet, the pie-clock is the read -------
  // (b59.41 player: "I don't like the slab — I would rather it just
  // appear under you and give you some time to move out")
  {
    for (const e of g.enemies) e.dead = true;
    p.hurtChain = 0; p.hurtChainT = 0; // R32: the chain must not tax this exact-hit assert
    p.x = ax; p.y = ay;
    const w = makeEnemy('warden', ax, ay - 720, 1);
    w.maxHp = 1e9; w.hp = 1e9; w.phase = 1;
    w.cds = { sweep: CFG.warden.cooldowns.sweep }; // what the roll would arm
    g.enemies.push(w);
    // declare it the way the roll would: one disc, landing under the feet
    w.drops = [{ x: ax, y: ay, t: 0, live: false, done: false, popT: 0, hit: false, size: 900 * swc.sizeMul }];
    w.dropsSpawned = 0; w.dropT = 0;
    w.state = 'sweepDrop'; w.stateT = swc.fuse + swc.flash + 0.05;
    g.update(1 / 60);
    assert(w.drops[0].live && Math.abs(w.drops[0].x - ax) < 1 && Math.abs(w.drops[0].y - ay) < 1, 'W: the drop lands where the player IS (under the feet)');
    const hp0 = p.hp;
    let guard = 0;
    while (w.state === 'sweepDrop' && guard++ < 200) { ster(); g.update(1 / 60); }
    assert(w.state === 'chase' && w.drops === null, `W: the fuse runs out, the fight resumes — ${w.state}`);
    assert(Math.abs((hp0 - p.hp) - w.dmg * swc.dmgMul) < 1, `W: a lingerer standing on the disc eats exactly one burn (${(hp0 - p.hp).toFixed(1)})`);
    assert(w.cds && w.cds.sweep > 0, `W: the drop sat down its cooldown (${w.cds.sweep.toFixed(1)}s)`);
  }

  // --- the answer: walk out of the disc, owe nothing ---------------------
  {
    for (const e of g.enemies) e.dead = true;
    p.x = ax; p.y = ay;
    const w = makeEnemy('warden', ax, ay - 720, 1);
    w.maxHp = 1e9; w.hp = 1e9; w.phase = 1;
    g.enemies.push(w);
    w.drops = [{ x: ax, y: ay, t: 0, live: false, done: false, popT: 0, hit: false, size: 900 * swc.sizeMul }];
    w.dropsSpawned = 0; w.dropT = 0;
    w.state = 'sweepDrop'; w.stateT = swc.fuse + swc.flash + 0.05;
    g.update(1 / 60); // it lands under the feet
    const R = 900 * swc.sizeMul / 2;
    p.x = ax + R + p.radius + 30; p.y = ay; // walk out (past the rim + margin)
    const hp0 = p.hp;
    let guard = 0;
    while (w.state === 'sweepDrop' && guard++ < 200) { ster(); g.update(1 / 60); }
    assert(p.hp === hp0, 'W: the answer works — walk out before the fuse and the burn passes');
  }

  // --- phase 3: the CHAIN (b59.131: the cave remembers — and walks) ------
  // (player, device: "all the sweeps end up on top of each other — spread
  // them out more, each one should only just touch the last and walk
  // towards the player")
  {
    for (const e of g.enemies) e.dead = true;
    p.x = ax - 400; p.y = ay; p.vx = 0; p.vy = 0;
    const w = makeEnemy('warden', ax - 800, ay, 1);
    w.maxHp = 1e9; w.hp = 1e9; w.phase = 3;
    g.enemies.push(w);
    const n = swc.n, SZ = 900 * swc.sizeMul;
    w.drops = [];
    for (let i = 0; i < n; i++) w.drops.push({ x: 0, y: 0, t: 0, live: false, done: false, popT: 0, hit: false, size: SZ });
    w.dropsSpawned = 0; w.dropT = 0;
    w.dropDirX = 1; w.dropDirY = 0; // the cast-locked fallback line (the real dispatch computes it)
    w.state = 'sweepDrop'; w.stateT = (n - 1) * swc.stagger + swc.fuse + swc.flash + 0.05;
    let last = 0;
    let guard = 0;
    const lands = []; // capture landing positions while the array is alive
    while (w.state === 'sweepDrop' && guard++ < 400) {
      ster(); g.update(1 / 60);
      if (w.dropsSpawned > last) {
        const d = w.drops[last]; // the disc that just spawned
        lands.push({ x: d.x, y: d.y });
        if (last === 0) { p.x = ax + 100; p.y = ay; } // walk — the chain aims where you ARE
      }
      last = w.dropsSpawned;
    }
    assert(lands.length === n, `W: phase 3 drops ${n} discs in quick succession (got ${lands.length})`);
    assert(Math.hypot(lands[0].x - (ax - 400), lands[0].y - ay) < 1, 'W: the first disc still lands under the feet (b59.41)');
    assert(Math.abs(Math.hypot(lands[1].x - lands[0].x, lands[1].y - lands[0].y) - SZ) < 1.5,
      `W: disc 2 lands one diameter from disc 1 — just touching (${Math.hypot(lands[1].x - lands[0].x, lands[1].y - lands[0].y).toFixed(1)} vs ${SZ})`);
    assert(Math.abs(Math.hypot(lands[2].x - lands[1].x, lands[2].y - lands[1].y) - SZ) < 1.5,
      'W: disc 3 lands one diameter from disc 2 (standing on the last, the fallback line walks past)');
    assert(Math.hypot(lands[1].x - (ax + 100), lands[1].y - ay) < 10,
      `W: the chain WALKED toward where the player is (disc 2 at ${(lands[1].x - ax).toFixed(0)} vs the player's +100)`);
    assert(Math.hypot(lands[n - 1].x - ax, lands[n - 1].y - ay) < 900 - SZ / 2, 'W: the chain stays in the room (the rim clamps it)');
    assert(w.state === 'chase' && w.drops === null, `W: the succession ends and the fight resumes — ${w.state}`);
  }

  // --- the field: the press, the scattered pie-clocks, triage ---------
  {
    for (const e of g.enemies) e.dead = true;
    p.hurtChain = 0; p.hurtChainT = 0; // the sweep's pain must not tax this exact-hit assert (R32 chain escalation)
    p.x = ax; p.y = ay;
    const w = makeEnemy('warden', ax - 300, ay, 1);
    w.maxHp = 1e9; w.hp = 1e9; w.phase = 2;
    w.cds = { field: CFG.warden.cooldowns.field }; // what the roll would arm
    g.enemies.push(w);
    // declare it the way the roll would (b59.99): 5 near the player,
    // appearing one at a time (nearest first), each with the same fuse
    w.fieldZones = [
      { x: ax + 120, y: ay, appear: fdc.appear, t: fdc.fuse, shown: false, popped: false, popT: 0 },
      { x: ax + 250, y: ay - 100, appear: fdc.appear + fdc.step, t: fdc.fuse, shown: false, popped: false, popT: 0 },
      { x: ax - 200, y: ay + 180, appear: fdc.appear + 2 * fdc.step, t: fdc.fuse, shown: false, popped: false, popT: 0 },
      { x: ax + 300, y: ay + 220, appear: fdc.appear + 3 * fdc.step, t: fdc.fuse, shown: false, popped: false, popT: 0 },
      { x: ax - 320, y: ay - 260, appear: fdc.appear + 4 * fdc.step, t: fdc.fuse, shown: false, popped: false, popT: 0 },
    ];
    w.fieldPopSnd = false;
    w.state = 'fieldSlam'; w.stateT = fdc.slam;
    let guard = 0;
    while (w.state === 'fieldSlam' && guard++ < 50) g.update(1 / 60);
    assert(w.state === 'field', `W: the press resolves into the ticking floor — ${w.state}`);
    // b59.99 fairness: at the floor's first tick, NOTHING is marked yet —
    // the first zone has a full 1.0s before it even appears
    assert(w.fieldZones.every((z) => !z.shown), 'W: b59.99 — no zone is on the floor before its own appearance (fairness)');
    // b59.162: the RUN-OFF-THE-PRESS — the player bolts across the 1.0s
    // gap before the first zone appears; the field must RE-LOCK to where
    // they bolted, not stay painted around the old spot
    p.x = ax + 500; p.y = ay;
    let guard2 = 0;
    while (!w.fieldZones[0].shown && guard2++ < 200) { ster(); g.update(1 / 60); }
    assert(w.fieldZones[0].shown, 'W: b59.162 — the first zone appeared on the floor');
    const z0d = Math.hypot(w.fieldZones[0].x - p.x, w.fieldZones[0].y - p.y);
    assert(z0d <= fdc.maxSpawn + 1, `W: b59.162 — zone 1 re-locked to the player's CURRENT position (${z0d.toFixed(0)}px from the live player, spread ${fdc.maxSpawn})`);
    // the pop still bites: stand on the re-locked zone, eat the exact hit
    p.x = w.fieldZones[0].x; p.y = w.fieldZones[0].y;
    const hp0 = p.hp;
    let guard3 = 0;
    while (!w.fieldZones[0].popped && guard3++ < 200) { ster(); g.update(1 / 60); }
    assert(Math.abs((hp0 - p.hp) - w.dmg * fdc.dmgMul) < 1, `W: the re-locked zone popped on the player who stood in it (${(hp0 - p.hp).toFixed(1)})`);
    // a player who keeps triaging — stepping clear of ANY armed zone
    // before its fuse (b59.175: 2.5s now; even at the old 1.0s, 240px to
    // clear at 290px/s was 0.83s) — is owed nothing by the floor
    p.x = ax - 500; p.y = ay;
    const hp1 = p.hp;
    let guard4 = 0;
    while (w.state === 'field' && guard4++ < 400) {
      ster(); g.update(1 / 60);
      if (w.state !== 'field') break; // the last tick ended the state (zones nulled)
      for (let pass = 0; pass < 4; pass++) { // clear every armed zone (a step may land in another)
        let moved = false;
        for (const z of w.fieldZones) {
          if (!z.shown || z.popped) continue;
          if (Math.hypot(p.x - z.x, p.y - z.y) < fdc.r + p.radius + 10) {
            const dx = p.x - z.x, dy = p.y - z.y, d = Math.hypot(dx, dy) || 1;
            p.x = z.x + (dx / d) * 300; p.y = z.y + (dy / d) * 300; // 300 > 240 + 14: clear
            moved = true;
          }
        }
        if (!moved) break;
      }
    }
    assert(w.state === 'chase' && w.fieldZones === null, `W: the field clears (no relic) — ${w.state}`);
    assert(p.hp === hp1, 'W: the remaining pops owed nothing to a player who triaged (b59.162: triage = leave each fresh zone before its fuse)');
    assert(w.cds && w.cds.field > 0, `W: the field sat down its cooldown (${w.cds.field.toFixed(1)}s)`);
  }

  // --- the echo: the lunge that plants its path -------------------------
  {
    for (const e of g.enemies) e.dead = true;
    p.hurtChain = 0; p.hurtChainT = 0; // the field's pain must not tax this exact-hit assert
    p.x = ax; p.y = ay - 200; // off the line — the dodge is the right answer
    const w = makeEnemy('warden', ax - 800, ay, 1);
    w.maxHp = 1e9; w.hp = 1e9; w.phase = 3;
    w.cds = { echo: CFG.warden.cooldowns.echo }; // what the roll would arm
    g.enemies.push(w);
    // declare it the way the roll would: a clean base lunge with e.echo
    w.echo = true;
    w.scoop = false; w.emberTrail = false; w.thrust = false; w.double = false; w.doubleUsed = false;
    w.state = 'telegraph'; w.stateT = ecc.telegraph;
    let guard = 0;
    while (w.state !== 'echoTrail' && guard++ < 90) { ster(); g.update(1 / 60); }
    assert(w.state === 'echoTrail', `W: the lunge ends and PLANTS its path — ${w.state}`);
    assert(w.echoZones && w.echoZones.length === ecc.n, `W: four zones stay on the lunge line (${w.echoZones ? w.echoZones.length : 0})`);
    // a player who dodged (off the line) is owed nothing by the trail
    const hp0 = p.hp;
    let guard2 = 0;
    while (!w.echoZones[0].popped && guard2++ < 50) { ster(); g.update(1 / 60); }
    assert(p.hp === hp0, 'W: crossing the line to dodge is free — the trail popped off the player');
    // ...but a player who LINGERS on the line eats the pop
    p.x = w.echoZones[1].x; p.y = w.echoZones[1].y;
    const hp1 = p.hp;
    let guard3 = 0;
    while (!w.echoZones[1].popped && guard3++ < 60) { ster(); g.update(1 / 60); }
    assert(Math.abs((hp1 - p.hp) - w.dmg * ecc.dmgMul) < 1, `W: lingering on the line is the tax (${(hp1 - p.hp).toFixed(1)})`);
    let guard4 = 0;
    while (w.state === 'echoTrail' && guard4++ < 120) { ster(); g.update(1 / 60); }
    assert(w.state === 'chase' && w.echoZones === null, `W: the trail clears (no relic) — ${w.state}`);
    assert(w.cds && w.cds.echo > 0, `W: the echo sat down its cooldown (${w.cds.echo.toFixed(1)}s)`);
  }
  checkState(g);
  console.log('W moving zones | the Warden earns three moving-zone verbs by phase (sweep p1 / field p2 / echo p3) — all told, all dodgeable, all dear — + the rest knob + the per-verb cooldowns');
}

// --- X: b59.38 — the twelve world-unique Warden signatures + the
//       weighted chase roll (b59.131: every off-cooldown verb is
//       weighted by its own cooldown — the signature is the HEAVIEST
//       weight, the fight's heartbeat by probability, not by rule) ----
{
  // 1) The table: every world owns exactly one NAMED signature (a real
  //    verb, not a twist), its cooldown (8-10s) outranks the base zones
  //    (5-7s) so the world's big move is the fight's heartbeat — and,
  //    b59.131, the heaviest weight in the weighted chase roll at its
  //    claim phase.
  const SIG = {
    neon: ['unravel', 0], ember: ['sunsets', 0], frost: ['stillness', 0],
    abyss: ['cloak', 1], inkwell: ['bleed', 1], candy: ['pinball', 1],
    garden: ['nest', 2], myth: ['gaze', 2], pantry: ['fork', 1],
    numbers: ['chalk', 2], desert: ['whip', 1], microbe: ['carrier', 2],
  };
  for (const [world, [verb, ph]] of Object.entries(SIG)) {
    const acts = wardenActs({ theme: world });
    assert(acts[ph] && acts[ph].verb === verb && !acts[ph].twist, `X: ${world} claims its signature (${verb}) at phase ${ph}`);
    assert(CFG.warden.acts[verb] && CFG.warden.cooldowns[verb] >= 8,
      `X: ${verb} has mechanics + a heartbeat cooldown (${CFG.warden.cooldowns[verb]}s ≥ 8)`);
    assert(wardenSignature({ theme: world }, { arch: 3, phase: ph }) === verb,
      `X: at phase ${ph} the ${world} Warden's signature is ${verb} (the heaviest roll weight it's allowed)`);
  }
  // The claim fits the WARDEN'S phase budget at that world's depth (d1-3
  // are 1-phase, d4-6 are 2-phase): a signature must be playable in the
  // world it belongs to.
  assert(wardenActs({ theme: 'neon' })[0].verb === 'unravel', 'X: neon (d1, 1-phase) earns the unravel from the start');
  assert(wardenSignature({ theme: 'neon' }, { arch: 1, phase: 0 }) === 'unravel', 'X: the neon Warden owns the unravel as its signature even at phase 0');

  const { g } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6; p.stats.damage = 0; p.stats.presence = 0; p.stats.overload = 0; p.xpNext = 1e9;
  const px = p.x, py = p.y;
  const gx = () => {
    for (const e of g.enemies) e.dead = true;
    g.enemyProjectiles.length = 0;
    p.x = px; p.y = py; p.vx = 0; p.vy = 0; // the reader stands home between reads
    p.invuln = 0; p.hurtChain = 0; p.hurtChainT = 0; p.rootT = 0;
  };
  const boss = (x, y, phase = 0) => {
    const w = makeEnemy('warden', x, y, 1);
    w.maxHp = 1e9; w.hp = 1e9; w.phase = phase;
    g.enemies.push(w);
    return w;
  };
  // step: one frame + the cull (the director seeds mobs that would reach
  // the sitting player mid-assert and muddle the exact damage reads —
  // `keep` marks the fixtures the asserts are about). A kill arms the
  // hitstop (the world holds its breath for the burst) — drain it first so
  // every step is a LIVE sim frame, not a frozen one.
  const step = () => {
    for (const e of g.enemies) if (!e.boss && !e.keep) e.dead = true;
    while (g.hitstop > 0) g.update(1 / 60);
    g.update(1 / 60);
  };
  const run = (w, state, frames) => { let guard = 0; while (w.state === state && guard++ < frames) step(); };
  // b59.131: the chase roll is weighted-RANDOM over the whole off-cooldown
  // pool (weight = the verb's own cooldown × the world accent) — a
  // dispatch pin FORCES the roll to its verb: Math.random is stubbed to
  // land in the verb's slice midpoint for one step, then restored.
  const forceVerb = (w, verb) => {
    const tw = CFG.themes.worlds[g.theme] || CFG.themes.neonEnv;
    const acc = (tw && tw.tune && tw.tune.verbs) || {};
    const W = wardenVerbPool(g, w);
    assert(W[verb] !== undefined, `X: forceVerb — ${verb} is in the ${g.theme} pool (${Object.keys(W).join(',')})`);
    const wOf = (k) => (CFG.warden.cooldowns[k] || 3.5) * (acc[k] || 1);
    let sum = 0, lo = 0;
    for (const k in W) {
      if (k === verb) lo = sum;
      sum += wOf(k);
    }
    const real = Math.random;
    Math.random = () => (lo + wOf(verb) / 2) / sum;
    try { step(); } finally { Math.random = real; }
  };

  // 2) The weighted chase roll (b59.131): one roll over the whole
  //    off-cooldown pool, weight ∝ the verb's own cooldown — the
  //    signature is the heaviest weight, not a guaranteed lead. A
  //    cooling signature simply sits out the pool.
  g.theme = 'neon';
  {
    gx();
    const w = boss(px, py - 400, 0);
    w.state = 'chase'; w.stateT = 0; w.cds = {};
    forceVerb(w, 'unravel');
    assert(w.state === 'unravel', `X: the roll can take the ready signature (forced to unravel: ${w.state})`);
    assert(w.cds.unravel > 0, `X: the signature sits out its cooldown (${w.cds.unravel.toFixed(1)}s)`);
    gx();
    const w2 = boss(px, py - 400, 0);
    w2.state = 'chase'; w2.stateT = 0; w2.cds = { unravel: 8 };
    step();
    assert(w2.state !== 'unravel', `X: a cooling signature waits — it sits out the pool, the fillers run (${w2.state})`);
  }

  // 3) The twelve, one by one (forced state, exact numbers).
  // --- neon: THE BODY UNRAVELS — three ghosts, three lines, one point ---
  g.theme = 'neon';
  {
    const un = CFG.warden.acts.unravel;
    // declare the phants the way the roll would — three anchors 90px
    // about the Warden, each aimed at where the player IS (here: straight
    // down at the player, 300px out — deterministic arrival math).
    const phants = () => [
      { x: px, y: py - 300, ang: Math.PI / 2, t: 0, fired: false },
      { x: px - 90, y: py - 300, ang: Math.atan2(300, 90), t: un.stagger, fired: false },
      { x: px + 90, y: py - 300, ang: Math.atan2(300, -90), t: 2 * un.stagger, fired: false },
    ];
    gx();
    const w = boss(px, py - 300, 0);
    w.state = 'unravel'; w.stateT = un.tell;
    w.unravelPhants = phants();
    run(w, 'unravel', 60);
    assert(w.state === 'unravelFire' && w.unravelPhants.length === 3, `X: unravel — three segments split (${w.state})`);
    const hp0 = p.hp; // the player stands where all three lines aim
    run(w, 'unravelFire', 90);
    assert(w.state === 'chase', `X: unravel — the fire resolves back to the hunt`);
    assert(Math.abs((hp0 - p.hp) - w.dmg * un.dmgMul) < 1,
      `X: unravel — standing where the lines aim costs exactly one tier hit (${(hp0 - p.hp).toFixed(1)}; the 0.6s i-frames gate the converging trio)`);
    // the answer: leave the point the lines aim at
    gx();
    const w2 = boss(px, py - 300, 0);
    w2.state = 'unravel'; w2.stateT = un.tell;
    w2.unravelPhants = phants();
    run(w2, 'unravel', 60);
    p.y += 300; // off the point, before the darts land
    const hp1 = p.hp;
    run(w2, 'unravelFire', 90);
    assert(p.hp === hp1, 'X: unravel — cross the point and the darts pass through the air you left');
  }

  // --- ember: THE SUN SETS — the lunge ends in a molten pool ----------
  g.theme = 'ember';
  {
    // b59.132 (device: "it places a tiny damage that disappeared very
    // quickly, no difficulty"): the pool is the world's big move — a
    // real floor commitment, not an aftertaste.
    const su0 = CFG.warden.acts.sunsets;
    assert(su0.poolR >= 120 && su0.life >= 5 && su0.dmgMul >= 1.5,
      `X: sunsets — the pool is a REAL commitment (r${su0.poolR} / ${su0.life}s / ${su0.dmgMul}×)`);
    gx();
    const w = boss(px + 300, py, 0);
    p.y += 300; // out from under the lunge (the charge runs along the home line)
    w.sunset = true;
    w.charge = Math.PI; w.trailX = px + 300; w.trailY = py;
    w.state = 'charge'; w.stateT = 0.3;
    run(w, 'charge', 60);
    assert(w.pools && w.pools.length === 1 && w.pools[0].kind === 'molten' && w.state === 'chase',
      `X: sunsets — the lunge PLANTS its impact point (${w.pools && w.pools[0].kind})`);
    const z = w.pools[0];
    w.x = z.x + 600; w.y = z.y + 600; // the body leaves; only the pool is under test
    p.x = z.x; p.y = z.y;
    const hp0 = p.hp;
    step();
    assert(Math.abs((hp0 - p.hp) - w.dmg * CFG.warden.acts.sunsets.dmgMul) < 1,
      `X: sunsets — the pool burns on contact, exactly once (${(hp0 - p.hp).toFixed(1)})`);
    assert(z.life < CFG.warden.acts.sunsets.life, 'X: sunsets — the pool ticks down (it is a moment, not a relic)');
  }

  // --- frost: THE STILLNESS — the swarm freezes, then the fast lunge --
  g.theme = 'frost';
  {
    gx();
    const w = boss(px + 500, py, 0);
    const m1 = makeEnemy('mote', px - 300, py, 1);
    m1.speed = 100; m1.keep = true;
    g.enemies.push(m1);
    g.frozenT = CFG.warden.acts.stillness.hold; // what the dispatch arms
    w.state = 'stillness'; w.stateT = 0.3;
    const mx = m1.x, my = m1.y;
    step();
    assert(m1.x === mx && m1.y === my, 'X: stillness — the whole swarm FREEZES (the room holds its breath)');
    // b59.53 (player: "make the floor visually and physically slippery
    // for a short time"): the floor turns to ICE — the grip goes, so a
    // released player GLIDES (damp 22 → iceDamp 2). Off the ice the grip
    // returns. (The dash keeps its own commitment — the rate branch.)
    // The Warden is PARKED in the stillness (stateT 1e9) while the
    // coasting steps run, so they can't carry the state machine past
    // the lunge the asserts below are about.
    w.stateT = 1e9;
    g.iceT = CFG.warden.acts.stillness.ice; // what the dispatch arms
    g.input.ax = 0; g.input.ay = 0; g.input.left = false; g.input.right = false;
    g.player.vx = 200; g.player.vy = 0;
    for (let i = 0; i < 30; i++) step();
    assert(g.player.vx > 15,
      `X: stillness — the ice is SLIPPERY: a released player glides (${g.player.vx.toFixed(1)} px/s after 0.5s on ice)`);
    // b59.135 (player, device: "the ice floor should also double the
    // player's normal movement speed to really make it felt"): the rink
    // is FAST — 2× normal top speed on ice (iceSpeed). Hold input 2s on
    // ice (damp 2 → 98% of target) and compare with the dry reference
    // (damp 22 → 100% of base); the ratio is the pin.
    g.player.vx = 0; g.player.vy = 0;
    g.input.ax = 1; g.input.ay = 0; g.input.left = false; g.input.right = true;
    for (let i = 0; i < 120; i++) step();
    const vIce = g.player.vx;
    g.iceT = 0; g.player.vx = 0; g.player.vy = 0;
    for (let i = 0; i < 30; i++) step();
    const vDry = g.player.vx;
    g.input.ax = 0; g.input.ay = 0; g.input.left = false; g.input.right = false;
    assert(vIce > 1.8 * vDry,
      `X: stillness — the rink is FAST too: on-ice top speed is 2× (on-ice ${vIce.toFixed(0)} vs off-ice ${vDry.toFixed(0)} px/s)`);
    g.iceT = 0;
    g.player.vx = 200;
    for (let i = 0; i < 30; i++) step();
    assert(g.player.vx < 5,
      `X: stillness — off the ice the grip returns (${g.player.vx.toFixed(1)} px/s after 0.5s)`);
    w.stateT = 0.3; // re-arm the hold's tail: let the calm resolve into the lunge
    run(w, 'stillness', 30);
    assert(w.state === 'telegraph' && w.stillLunge, `X: stillness — the calm resolves into the fast lunge (${w.state})`);
    run(w, 'telegraph', 40);
    assert(w.state === 'charge' && Math.abs(w.stateT - CFG.warden.acts.stillness.dur) < 1 / 60,
      `X: stillness — the lunge is the ${CFG.warden.acts.stillness.dur}s one at ${CFG.warden.acts.stillness.speedMul}×`);
    g.frozenT = 0; g.iceT = 0;
  }

  // --- abyss: THE CLOAK — it vanishes and reappears behind you --------
  g.theme = 'abyss';
  {
    gx();
    const cl = CFG.warden.acts.cloak;
    const w = boss(px - 400, py, 1);
    w.state = 'cloak'; w.stateT = 0.01; // expired in frame one: the vanish resolves this step
    step();
    assert(Math.abs(w.x - (px + cl.gap)) < 1 && Math.abs(w.y - py) < 1,
      `X: cloak — the reappearance is BEHIND the player (${cl.gap}px, the far side of them, the side they are not looking)`);
    const sting = g.enemyProjectiles.filter((q) => q.boss);
    assert(sting.length === cl.stingN && Math.abs(sting[0].dmg - w.dmg * cl.stingDmg) < 0.01,
      `X: cloak — the sting fires on the spot (${sting.length}-shot, ${sting[0].dmg.toFixed(1)})`);
    assert(cl.stingLife === 1.0 && sting[0].life <= cl.stingLife + 0.01 && sting[0].life > cl.stingLife - 0.05,
      `X: b59.86 — the sting's reach is one number (stingLife × ${cl.stingSpeed} = ${cl.stingSpeed * cl.stingLife}px — the countdown ring's starting radius)`);
    assert(w.state === 'chase', 'X: cloak — the fight resumes from the new position');
    // b59.64 (device: "let it chase you a bit — doesn't have to have a
    // predetermined end point, just telegraph it"): through the REAL roll
    // the mark starts at the vanish and PURSUES the live "behind the
    // player" point — standing still lets it settle (the old ambush),
    // running and it lags behind the runner.
    gx();
    p.invuln = 1; // the sting may find the standing player; the read is position, not pain
    const w3 = boss(px - 400, py, 1);
    w3.state = 'chase'; w3.stateT = 0; w3.cds = {};
    forceVerb(w3, 'cloak');
    assert(w3.state === 'cloak', `X: b59.64 — the abyss signature can lead the fight (forced to cloak: ${w3.state})`);
    assert(Math.abs(w3.cloakX - (px - 400)) < 30 && Math.abs(w3.cloakY - py) < 30,
      `X: b59.64 — the mark starts where it vanished (${w3.cloakX?.toFixed(0)},${w3.cloakY?.toFixed(0)} vs the vanish at ${px - 400})`);
    run(w3, 'cloak', Math.ceil((cl.vanish + cl.holdFreeze) * 60) + 4); // the reader stands still (b59.176: + the frozen read)
    assert(Math.abs(w3.x - (px + cl.gap)) < 100 && Math.abs(w3.y - py) < 100,
      `X: b59.64 — standing still, the pursuit settles behind the player (${w3.x.toFixed(0)} vs ideal ${px + cl.gap})`);
    gx();
    p.invuln = 1;
    const w4 = boss(px - 400, py, 1);
    w4.state = 'chase'; w4.stateT = 0; w4.cds = {};
    forceVerb(w4, 'cloak');
    p.x = px + 300; // the reader RUNS during the vanish
    run(w4, 'cloak', Math.ceil((cl.vanish + cl.holdFreeze) * 60) + 4);
    assert(w4.x > px + cl.gap + 50 && w4.x < px + 300 + cl.gap,
      `X: b59.64 — running, the mark CHASES: ${w4.x.toFixed(0)} is past the old fixed mark (${px + cl.gap}) but lags the live ideal (${px + 300 + cl.gap})`);
    // b59.176 (player, device: "pause the indicator 0.5s before it emerges
    // and have it come out THERE"): in the last holdFreeze the mark is
    // FROZEN — the landing spot is locked for the final readable beat.
    gx();
    p.invuln = 1;
    const w5 = boss(px - 400, py, 1);
    w5.state = 'chase'; w5.stateT = 0; w5.cds = {};
    forceVerb(w5, 'cloak');
    run(w5, 'cloak', Math.ceil(cl.vanish * 60) + 2); // the chase phase is over: inside the freeze
    const fx0 = w5.cloakX, fy0 = w5.cloakY;
    p.x = px + 900; // the reader bolts — a live chase would swing hard
    for (let i = 0; i < 10; i++) step();
    assert(Math.abs(w5.cloakX - fx0) < 0.01 && Math.abs(w5.cloakY - fy0) < 0.01,
      `X: b59.176 — the mark is FROZEN in the last ${cl.holdFreeze}s (the reader bolts to ${px + 900}, the light does not follow)`);
  }

  // --- inkwell: THE BLEED — the blot lands and SLOWSLY SPREADS --------
  g.theme = 'inkwell';
  {
    gx();
    const bl = CFG.warden.acts.bleed;
    const w = boss(px + 300, py, 1);
    w.state = 'bleed'; w.stateT = 0.01; // expired in frame one: the blot lands this step
    w.bleedX = px; w.bleedY = py + 400; // the aim-lock — ON the player's spot: the worst case, eaten, not watched
    p.x = px; p.y = py + 400; p.invuln = 0; p.hurtChain = 0; // the reader stands in the lock from the tell
    const hpL = p.hp;
    step();
    assert(w.pools && w.pools[0].kind === 'ink' && w.pools[0].r === bl.r0, `X: bleed — the blot lands (${w.pools && w.pools[0].r} → ${bl.r1})`);
    assert(p.hp === hpL, 'X: bleed — the landing frame bites nothing (b59.179: the instant sting is gone)');
    const r0 = w.pools[0].r;
    // b59.179 (device: "immediately starts damaging"): the first bite is a
    // FULL CADENCE after landing — standing in the blot from the landing,
    // the reader is clean for bl.tick seconds (was tickT: 0)
    for (let i = 0; i < Math.floor(bl.tick * 60) - 3; i++) step();
    assert(p.hp === hpL, `X: bleed — no instant sting: a full ${bl.tick}s after landing and still clean (b59.179)`);
    let guardB = 0;
    while (p.hp === hpL && guardB++ < 120) step();
    assert(w.pools && w.pools[0].r > r0 + 10, `X: bleed — the ink SPREADS over its grow window (${(w.pools[0].r - r0).toFixed(0)}px)`);
    assert(Math.abs((hpL - p.hp) - w.dmg * bl.dmgMul) < 1, `X: bleed — it bites where it reaches (${(hpL - p.hp).toFixed(1)})`);
    // b59.179 (device: "just appears without any pre-indication"): the
    // REAL cast holds the 0.7s tell and seeds the blot's wobble (the
    // stain's aperiodic edge, stable across the tell — render.js draws
    // the ink forming at the locked point, the pool's own size + colours)
    const w2 = boss(px + 300, py, 1);
    w2.state = 'chase'; w2.stateT = 0; w2.cds = {};
    forceVerb(w2, 'bleed');
    assert(w2.state === 'bleed' && w2.stateT === bl.tele && Array.isArray(w2.bleedWob) && w2.bleedWob.length === 14,
      `X: bleed — the real cast: the ${bl.tele}s tell holds, the blot's wobble is seeded (b59.179: the pixel tell exists)`);
    assert(!w2.pools, 'X: bleed — nothing lands before the tell expires');
  }

  // --- candy: THE GUMDROP PINBALL — three balls, the walls are the clock
  g.theme = 'candy';
  {
    gx();
    const pb = CFG.warden.acts.pinball;
    g.arena = { x: px, y: py, r: 300, t: 0 };
    const w = boss(px + 700, py + 700, 1); // the body kites the traffic from far off — only the balls are under test
    w.state = 'pinball'; w.stateT = 0.2;
    w.pinballs = [{ x: px + 300 - pb.r - 2, y: py, vx: pb.speed, vy: 0 }]; // at the wall, heading in
    step();
    assert(w.pinballs[0].vx < 0, 'X: pinball — the balls ricochet off the arena wall');
    p.invuln = 0; p.hurtChain = 0;
    w.pinballs = [{ x: px, y: py, vx: 0, vy: 0 }]; // a gumdrop on the player
    w.state = 'pinball'; w.stateT = 1;
    const hp0 = p.hp;
    step();
    assert(Math.abs((hp0 - p.hp) - w.dmg * pb.dmgMul) < 1, `X: pinball — contact bites, exactly once (${(hp0 - p.hp).toFixed(1)})`);
    w.stateT = 0.01;
    step();
    assert(w.state === 'chase' && w.pinballs === null, 'X: pinball — the traffic clears (no relic)');
    g.arena = null;
  }

  // --- garden: THE NEST — a shootable body that hatches ----------------
  g.theme = 'garden';
  {
    gx();
    const ns = CFG.warden.acts.nest;
    const w = boss(px + 400, py, 2);
    const nest = makeEnemy('husk', px, py, g.depthScale.hp);
    nest.speed = 0; nest.dmg = 0; nest.nest = true; nest.keep = true;
    g.enemies.push(nest);
    w.nestRef = nest;
    w.hatchT = 0.01; w.hatches = 0; // expired in frame one: it hatches this step
    w.state = 'nest'; w.stateT = ns.hatchEvery * ns.hatches;
    step();
    const hatched = g.enemies.filter((e) => !e.boss && e.kind === 'mote' && !e.dead && Math.hypot(e.x - nest.x, e.y - nest.y) < 120);
    assert(w.hatches === 1 && hatched.length === ns.hatchN, `X: nest — it HATCHES a wave of bugs (${hatched.length})`);
    g.damageEnemy(nest, 1e9); // the counter: break it
    step();
    assert(w.state === 'chase' && w.nestRef === null, 'X: nest — break it and the move ends (the counter is the tool)');
  }

  // --- myth: THE IDOL'S GAZE — the bolt ROOTS the feet -----------------
  g.theme = 'myth';
  {
    gx();
    const gz = CFG.warden.acts.gaze;
    const w = boss(px - 400, py, 2);
    w.state = 'gazeLock'; w.stateT = 0.01; // expired in frame one: the bolt flies this step
    w.gazeAng = 0; // aimed at the player
    w.gazeX = px; w.gazeY = py; // b59.46: the locked point (the roll sets it; the marker is drawn there)
    step();
    const bolt = g.enemyProjectiles.find((q) => q.gaze);
    assert(bolt && Math.abs(bolt.dmg - w.dmg * gz.dmgMul) < 0.01, `X: gaze — the bolt rides the tier × ${gz.dmgMul} (${bolt && bolt.dmg.toFixed(1)})`);
    // b59.124 (player, device: "the bolt didn't even always live long
    // enough to reach the point it targeted"): the life is DISTANCE-
    // BASED — it must cover the full lock distance at bolt speed, with a
    // beat to spare (the old fixed 0.8s died ~416px short at 520 px/s).
    const gzd = Math.hypot(w.gazeX - w.x, w.gazeY - w.y);
    assert(bolt && bolt.life * gz.boltSpeed >= gzd * 0.98, `X: gaze — the bolt LIVES to the locked point (${gzd.toFixed(0)}px in ${bolt && bolt.life.toFixed(2)}s)`);
    bolt.x = px; bolt.y = py + 10; bolt.vx = 0; bolt.vy = 0; // park it on the player
    step();
    assert(p.rootT > 0, `X: gaze — the bolt ROOTS the player (${p.rootT.toFixed(2)}s of stone)`);
    step();
    assert(Math.abs(p.vx) < 5 && Math.abs(p.vy) < 5, 'X: gaze — rooted: the feet are stone (the dash is the break)');
  }

  // --- pantry: THE FORK — the cutlery answers; the crossing IS the tell
  g.theme = 'pantry';
  g.arena = { x: px, y: py, r: 900, t: 0 };
  {
    gx();
    const fk = CFG.warden.acts.fork;
    assert(fk.cast === 0.5 && fk.speed === 330 && fk.dmgMul === 1.3 && fk.lead === 136 && fk.half === 136 && fk.tail === 24,
      'X: fork — the dials (0.5s stop, 330px/s crossing (b59.158: 1.5×), 1.3× tine, the head IS the bite 136±136 (b59.158: 4× wider), tail 24 = the neck stub (b59.179: just the head))');
    assert(Math.abs(CFG.warden.cooldowns.fork - 8.0) < 1e-9, 'X: fork — the 8.0s heartbeat (the phase-1 signature)');
    // the real dispatch: the roll can take the ready fork at phase 1
    const w = boss(px + 300, py, 1);
    w.state = 'chase'; w.stateT = 0; w.cds = {};
    forceVerb(w, 'fork');
    assert(w.state === 'forkCast' && !w.forkA, `X: fork — the pantry Warden LEADS with the fork and STOPS to call it (state ${w.state})`);
    const wx0 = w.x, wy0 = w.y;
    for (let i = 0; i < 10; i++) step(); // mid-cast
    assert(w.state === 'forkCast' && w.x === wx0 && w.y === wy0, 'X: fork — the stop is a FULL stop (the steel is not on the table yet)');
    w.stateT = 0.01;
    step();
    assert(w.state === 'chase' && w.forkA, `X: fork — the fork surfaces at the rim and the Warden ATTACKS ON (state ${w.state})`);
    // park the boss out of the 900px aim range (no autofire, no contact)
    // for the exact reads below — the flight is state-independent anyway.
    w.speed = 0; w.stateT = 999; w.x = px - 899; w.y = py;
    const f = w.forkA;
    assert(Math.abs(Math.hypot(f.x0 - p.x, f.y0 - p.y) - 900) < 1, 'X: fork — it surfaces ON the rim (the kitchen side)');
    assert(Math.abs(f.len - (2 * 900 + 40 + fk.tail)) < 2, 'X: fork — the lane is the FULL diameter through the player, plus the margin AND the neck stub (b59.176: the whole fork clears the rim before it vanishes)');
    const Wf = wardenVerbPool(g, w);
    assert(Wf.fork === undefined, 'X: fork — in flight, the fork sits out the pool (its 8s runs from the despawn)');
    // the crossing: its own clock, at 220px/s, riding the locked lane
    const d0 = w.forkT;
    for (let i = 0; i < 30; i++) step();
    assert(w.forkA && Math.abs(w.forkT - (d0 + 30 * fk.speed / 60)) < 1.5, `X: fork — it crosses on its own clock at ${fk.speed}px/s while the fight runs on`);
    assert(Math.hypot(w.forkX - (f.x0 + f.dx * w.forkT), w.forkY - (f.y0 + f.dy * w.forkT)) < 1e-6, 'X: fork — the body rides the locked lane');
    // the tines: one hit per crossing, 1.3× — the bite is the drawn comb
    // (b59.114's 1:1, re-based b59.158: the red zone is 136±136 ahead of
    // the body — 0..272 — so "behind the tines" is BEHIND the body now)
    p.invuln = 0; p.hurtChain = 0; p.hurtChainT = 0;
    p.x = w.forkX + f.dx * -140; p.y = w.forkY + f.dy * -140; // on the neck stub, behind the head
    const hpSteel = p.hp;
    for (let i = 0; i < 10; i++) step();
    assert(!w.forkHit && p.hp === hpSteel, 'X: fork — the steel behind the head does not bite (the hazard is the drawn head, b59.179)');
    p.x = w.forkX + f.dx * 136; p.y = w.forkY + f.dy * 136; // stand on the tine zone
    const hp0 = p.hp;
    let guard = 0;
    while (!w.forkHit && guard++ < 90) step();
    assert(w.forkHit && Math.abs((hp0 - p.hp) - w.dmg * fk.dmgMul) < 1, `X: fork — the tines land once (1.3× = ${(hp0 - p.hp).toFixed(1)})`);
    const hp1 = p.hp;
    p.x = w.forkX + f.dx * 400; p.y = w.forkY + f.dy * 400; // step off the lane (the comb ends at 272 + 136 reach)
    for (let i = 0; i < 30; i++) step();
    assert(p.hp === hp1, 'X: fork — one tine hit per crossing (the pass is one threat)');
    // the whiff: it crosses the WHOLE arena and is GONE (no scrape, no
    // retract, no groove — b59.176), the 8s starts at despawn
    w.forkT = w.forkA.len - 2; // just short of the far rim
    let guard2 = 0;
    while (w.forkA && guard2++ < 30) step();
    assert(w.forkA === null && !w.forkGroove, 'X: fork — rim to rim and GONE (b59.176: no black groove line left on the cloth)');
    assert(w.cds.fork > 0, 'X: fork — the 8s heartbeat starts at the despawn');
    // b59.179 (device: "it despawns if it bumps into the warden, it should
    // only be a hazard for the player"): the three-shot counter is RETIRED —
    // on a Split-fan build the player's own bullets, all converging on the
    // Warden (which the fork crosses right next to), clinked it out
    // mid-crossing and it read as a collision. The fork is a pure
    // player-side hazard: it bumps nothing, and only the far rim ends it.
    assert(!('shots' in fk) && typeof g.forkShotStrike === 'undefined',
      'X: fork — the shot-counter is gone (b59.179: the counter is the dash\'s i-frames now)');
    gx();
    const w2 = boss(px + 300, py, 1);
    w2.state = 'chase'; w2.stateT = 0; w2.cds = {};
    forceVerb(w2, 'fork'); // the real dispatch: the cast
    w2.stateT = 0.01;
    step(); // the surface
    assert(w2.forkA, `X: fork — the crossing runs (state ${w2.state})`);
    w2.speed = 0; w2.stateT = 999; w2.x = px - 899; w2.y = py; // park (autofire can't reach the lane)
    w2.forkT = 300; // mid-lane
    // the Warden's body ON the steel, mid-crossing — nothing despawns:
    w2.x = w2.forkX; w2.y = w2.forkY;
    const t2 = w2.forkT;
    for (let i = 0; i < 15; i++) step();
    assert(w2.forkA && w2.forkT > t2 + 15 * fk.speed / 60 - 1.5,
      'X: fork — it bumps nothing: the Warden standing on the lane changes nothing, the crossing goes on (b59.179)');
    let guard5 = 0;
    w2.forkT = w2.forkA.len - 2; // just short of the far rim
    while (w2.forkA && guard5++ < 30) step();
    assert(w2.forkA === null && !w2.forkGroove, 'X: fork — only the rim despawns it (b59.176: nothing left behind)');
    assert(w2.cds.fork > 0, 'X: fork — the 8s heartbeat starts at the despawn');
    g.arena = null;
  }

  // --- numbers: THE CHALK CIRCLE — one precise circle, the math is exact
  g.theme = 'numbers';
  {
    gx();
    const ch = CFG.warden.acts.chalk;
    const w = boss(px + 400, py, 2);
    w.state = 'chalkMark'; w.stateT = ch.mark;
    w.chalkX = px; w.chalkY = py; w.chalkR = ch.r0;
    p.invuln = 0; p.hurtChain = 0;
    const hp0 = p.hp; // the player stands in the middle of the math
    let guard = 0;
    while (w.state !== 'chase' && guard++ < 120) step();
    assert(Math.abs((hp0 - p.hp) - w.dmg * ch.dmgMul) < 1, `X: chalk — the centre of the circle is the price (${(hp0 - p.hp).toFixed(1)} = tier × ${ch.dmgMul})`);
    // the answer: leave the circle while it shrinks
    gx();
    const w2 = boss(px + 400, py, 2);
    w2.state = 'chalkMark'; w2.stateT = ch.mark;
    w2.chalkX = px; w2.chalkY = py; w2.chalkR = ch.r0;
    p.y += 300; // out of the 150px lock, trivially, in frame one
    const hp1 = p.hp;
    guard = 0;
    while (w2.state !== 'chase' && guard++ < 120) step();
    assert(p.hp === hp1, 'X: chalk — clear the circle and the math owes you nothing');
  }

  // --- desert: THE TAIL WHIP — the crescent around its own body -------
  g.theme = 'desert';
  {
    gx();
    const wh = CFG.warden.acts.whip;
    // b59.114 (audit, FE): the voice pin — the windup no longer borrows
    // the Foundry's stomp groan; the swing CRACKS (whipSwing).
    const played = [];
    const oldAudio = g.audio;
    g.audio = { play: (n) => { played.push(n); }, startCrackHiss() { return () => {}; }, setIntensity() {}, setPressure() {}, setDensity() {}, setDim() {}, setWell() {}, setBall() {}, startMusic() {}, stopMusic() {}, muted: false };
    // b59.114: dispatch-driven — a manual `whipWind` entry would bypass the
    // windup voice this pin is about. The desert Warden's whip is the
    // heaviest ready weight: forced to the whip, silent windup, then the
    // crack.
    const w = boss(px - 150, py, 1); // the player stands 150px out, on the aim
    w.state = 'chase'; w.stateT = 0; w.cds = {};
    forceVerb(w, 'whip');
    assert(w.state === 'whipWind', `X: whip — the desert Warden LEADS with the tail whip (state ${w.state})`);
    w.whipHit = false; // the dispatch locked whipAng0 at 0 (the player is straight ahead)
    p.invuln = 0; p.hurtChain = 0;
    const hp0 = p.hp;
    let guard = 0;
    while (w.state !== 'chase' && guard++ < 60) step();
    assert(Math.abs((hp0 - p.hp) - w.dmg * wh.dmgMul) < 1, `X: whip — the swing lands ONCE for the whole arc (${(hp0 - p.hp).toFixed(1)})`);
    // the answer: stay off it (b59.75: the arc is now 400px reach — the tax is mid-range)
    gx();
    const w2 = boss(px - 500, py, 1); // the player is now 500px out: beyond the doubled crescent
    w2.state = 'chase'; w2.stateT = 0; w2.cds = {};
    forceVerb(w2, 'whip');
    assert(w2.state === 'whipWind', `X: whip — the roll holds on the second read (state ${w2.state})`);
    w2.whipHit = false;
    const hp1 = p.hp;
    guard = 0;
    while (w2.state !== 'chase' && guard++ < 60) step();
    assert(p.hp === hp1, 'X: whip — beyond the crescent the swing passes over (distance is the answer)');
    assert(!played.includes('stompLift'), 'X: whip — the windup no longer borrows the Foundry\'s groan (b59.114)');
    assert(played.includes('whipSwing'), 'X: whip — the swing CRACKS (the 0.4s hazard has its own voice, b59.114)');
    g.audio = oldAudio;
  }

  // --- microbe: THE CARRIER — mark a cell, shoot it or watch it burst --
  g.theme = 'microbe';
  {
    gx();
    const cr = CFG.warden.acts.carrier;
    const w = boss(px + 300, py, 2);
    const cell = makeEnemy('mote', px + 100, py, 1);
    cell.keep = true;
    g.enemies.push(cell);
    w.state = 'carrier'; w.stateT = 0.1;
    w.carrierCell = cell;
    cell.infect = cr.mark; // the swell (the render reads it)
    g.damageEnemy(cell, 1e9); // the counter: shoot the marked cell
    step();
    assert(w.state === 'chase' && g.enemyProjectiles.length === 0, 'X: carrier — shoot the marked cell and the move fizzles (no burst)');
    // left alone, the cell bursts
    gx();
    const w2 = boss(px + 300, py, 2);
    const cell2 = makeEnemy('mote', px + 60, py, 1); // inside the puff's reach, clear of the player's body
    cell2.keep = true;
    g.enemies.push(cell2);
    w2.state = 'carrier'; w2.stateT = 0.01; // expired in frame one: the cell bursts this step
    w2.carrierCell = cell2;
    cell2.infect = cr.mark;
    p.invuln = 0; p.hurtChain = 0;
    const hp0 = p.hp;
    step();
    const darts = g.enemyProjectiles.filter((q) => q.boss);
    assert(darts.length === cr.dartN && Math.abs(darts[0].dmg - w2.dmg * cr.dartDmg) < 0.01,
      `X: carrier — the cell bursts into ${cr.dartN} darts (${darts.length})`);
    assert(Math.abs((hp0 - p.hp) - w2.dmg * cr.puffDmg) < 1, `X: carrier — the puff bites at its centre (${(hp0 - p.hp).toFixed(1)}; the i-frames gate the darts)`);
    assert(cell2.dead, 'X: carrier — the burst consumes the cell');
  }

  checkState(g);
  console.log('X world signatures | every Warden owns a NAMED move (12 worlds, 12 shapes) that WEIGHTS the fight by cooldown — the heaviest roll weight, the heartbeat by probability (b59.131) — all told, all dodgeable, three of them shootable (the nest, the fork, the marked cell)');
}

// --- Y: b59.41 — the device build: the Warden HP table + the tighter
//       cadence, the ROOM-VERBS (seam / pursuit — the kiting-range
//       answer), the sweep that detonates where you stand, and Sap as the
//       light-mender (mote-heal, not lifesteal) ---------------------------
{
  // 1) The Warden HP curve: b59.116's staircase (d3 ×2 / d4 ×3 / d5 ×5 vs
  //    the b59.41 table), ×1.5/depth to d8, then the continuation
  //    (b59.137: ×1.15 — was ×1.1).
  //    d1-2 untouched (the learnable gate, b59.15).
  const d8 = CFG.warden.hpEarly[7];
  assert(CFG.warden.hpEarly.length === 8 && wardenHp(1) === 5000 && wardenHp(2) === 10000 && wardenHp(8) === d8,
    `Y: the early gates are events, not footnotes (${CFG.warden.hpEarly.join(' / ')} — the b59.116 staircase)`);
  assert(Math.abs(wardenHp(9) - d8 * CFG.warden.hpGrowth) < 1 && Math.abs(wardenHp(10) - d8 * Math.pow(CFG.warden.hpGrowth, 2) * 1.40) < 1,
    `Y: depth 9+ continues the ×${CFG.warden.hpGrowth} growth from the d8 value (d9 ${wardenHp(9).toFixed(0)}; d10 ${wardenHp(10).toFixed(0)} — ×1.40 from the b60.3 meat shape, pinned per-depth in Case V)`);
  assert(wardenHp(2) > wardenHp(1) && wardenHp(3) > wardenHp(2) && wardenHp(4) > wardenHp(3) && wardenHp(5) > wardenHp(4), 'Y: the whole HP curve rises — the late game doesn\'t dip');

  // 2) The cadence: the rest between attacks is shorter (~-30%) — the
  //    fight presses harder without touching any single verb's cooldown.
  assert(CFG.warden.rest.min === 1.1 && CFG.warden.rest.max === 1.9,
    `Y: the Warden's rest tightened to ${CFG.warden.rest.min}–${CFG.warden.rest.max}s (was 1.6–2.6; the per-verb cooldowns are untouched)`);

  // 3) The room-verbs: phase locks (the b59.15 contract — none in the
  //    phase-0 read) and sub-signature cooldowns (8-10s still outrank).
  const fake = { theme: 'neon' };
  const y0 = wardenVerbPool(fake, { arch: 1, phase: 0 });
  assert(!y0.seam && !y0.pursuit, 'Y: the phase-0 read is untouched — no room-verb in the learnable gate');
  const y1 = wardenVerbPool(fake, { arch: 1, phase: 1 });
  assert(y1.seam !== undefined && y1.pursuit !== undefined, 'Y: phase 1 earns the seam + the hunters');
  const y2 = wardenVerbPool(fake, { arch: 1, phase: 2 });
  assert(y2.seam !== undefined && y2.pursuit !== undefined && y2.heart === undefined,
    'Y: b59.82 — the heart is CUT: no phase-2 room-verb (it was a second "ring crosses the room" beside the shockwave)');
  for (const [v, cd] of [['seam', 6.5], ['pursuit', 5.5]]) {
    assert(Math.abs(CFG.warden.cooldowns[v] - cd) < 1e-9, `Y: ${v} sits out ${cd}s (with the base zones, under the 8-10s signatures)`);
  }

  const { g } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6; p.stats.damage = 0; p.stats.presence = 0; p.stats.overload = 0; p.xpNext = 1e9;
  const px = p.x, py = p.y;
  g.arena = { x: px, y: py, r: 900, t: 0 };
  const gx = () => {
    for (const e of g.enemies) e.dead = true;
    g.enemyProjectiles.length = 0;
    p.x = px; p.y = py; p.vx = 0; p.vy = 0; // the reader stands home between reads
    p.invuln = 0; p.hurtChain = 0; p.hurtChainT = 0; p.rootT = 0;
  };
  const boss = (x, y, phase = 0) => {
    const w = makeEnemy('warden', x, y, 1);
    w.maxHp = 1e9; w.hp = 1e9; w.phase = phase;
    g.enemies.push(w);
    return w;
  };
  const step = () => {
    for (const e of g.enemies) if (!e.boss && !e.keep) e.dead = true;
    while (g.hitstop > 0) g.update(1 / 60);
    g.update(1 / 60);
  };
  const run = (w, state, frames) => { let guard = 0; while (w.state === state && guard++ < frames) step(); };

  // --- the drop lands under your feet, wherever the fight is -------------
  // (device: "the aoe target move always goes to the edge of the arena…
  //  if the fight is in the middle it poses no threat") — the slab is
  // gone: the disc drops at YOUR POSITION, mid-room, with a fuse.
  {
    gx();
    p.x = px + 300; p.y = py + 200; // the fight holds mid-room, off-center
    const sw = CFG.warden.acts.sweep;
    const w = boss(px - 700, py, 1);
    w.cds = { sweep: CFG.warden.cooldowns.sweep };
    w.drops = [{ x: p.x, y: p.y, t: 0, live: false, done: false, popT: 0, hit: false, size: 900 * sw.sizeMul }];
    w.dropsSpawned = 0; w.dropT = 0;
    w.state = 'sweepDrop'; w.stateT = sw.fuse + sw.flash + 0.05;
    run(w, 'sweepDrop', 5); // a few frames: the disc lands (before the state resolves)
    assert(w.dropsSpawned === 1 && w.drops[0].live, `Y: drop — it landed (state ${w.state})`);
    assert(Math.hypot(w.drops[0].x - (px + 300), w.drops[0].y - (py + 200)) < 2, `Y: drop — it lands AT the player's mid-room position (${Math.hypot(w.drops[0].x - (px + 300), w.drops[0].y - (py + 200)).toFixed(1)}px off), not at the arena's edge`);
    run(w, 'sweepDrop', 240); // the rest: the fuse runs, it burns, the fight resumes
    assert(w.state === 'chase' && w.drops === null, `Y: drop — the fuse runs, the fight resumes (${w.state})`);
  }

  // --- seam: THE CAVE CUTS -----------------------------------------------
  // A full-arena line locks THROUGH your position (perpendicular to the
  // room-center→you axis: the cross is a run toward or away from the
  // center — the kiting axis itself). One burn per seam.
  {
    gx();
    p.hurtChain = 0; p.hurtChainT = 0;
    const sm = CFG.warden.acts.seam;
    const w = boss(px - 400, py - 300, 1);
    w.cds = { seam: CFG.warden.cooldowns.seam };
    p.x = px + 300; p.y = py + 200;
    const ddx = 300, ddy = 200, dlen = Math.hypot(ddx, ddy);
    const perx = -ddy / dlen, pery = ddx / dlen; // the roll's unit perpendicular
    const L = 900 * 1.2;
    w.seam = { x1: p.x - perx * L, y1: p.y - pery * L, x2: p.x + perx * L, y2: p.y + pery * L, w: sm.width, hit: false };
    w.state = 'seamMark'; w.stateT = sm.mark;
    run(w, 'seamMark', 90);
    assert(w.state === 'seamFlash', `Y: seam — the line locks at your position, then burns (state ${w.state})`);
    const hp0 = p.hp;
    run(w, 'seamFlash', 40);
    assert(Math.abs((hp0 - p.hp) - w.dmg * sm.dmgMul) < 1, `Y: seam — standing on the line costs exactly one hit (${(hp0 - p.hp).toFixed(1)})`);
    assert(w.state === 'chase' && w.seam === null && w.cds.seam > 0, 'Y: seam — one burn per seam (a beat, not a tick), then the cooldown');
    // the answer: cross the line before the flash. The cross is a run
    // ALONG the room-center→you axis (the line runs perpendicular to it).
    // Each warden is declared MID-FLASH (it burns on the next update) and
    // the previous boss's death is resolved in a pre-step, so the burn is
    // the only thing that can touch the player.
    const udx = 300 / dlen, udy = 200 / dlen; // the axis unit: center → you
    gx();
    p.hurtChain = 0; p.hurtChainT = 0;
    step(); // the previous boss's death resolves before the read
    p.x = px + 300; p.y = py + 200;
    const w2 = boss(px - 400, py - 300, 1);
    w2.cds = { seam: CFG.warden.cooldowns.seam };
    w2.seam = { x1: p.x - perx * L, y1: p.y - pery * L, x2: p.x + perx * L, y2: p.y + pery * L, w: sm.width, hit: false };
    w2.state = 'seamFlash'; w2.stateT = sm.flash; // declared mid-burn
    p.x += udx * (sm.width + 60); p.y += udy * (sm.width + 60); // crossed the line
    const hp1 = p.hp;
    step();
    assert(p.hp === hp1, 'Y: seam — cross the line and the burn passes through the space you left');
    // the band edge (QA b59.41 B1): the hit test is a HALF-width — the old
    // full-width test reached ~2.5× past the drawn band. Just outside the
    // band you owe nothing, just inside you owe the burn.
    const edge = sm.width / 2 + p.radius * 0.6;
    gx();
    step(); // the previous boss's death resolves before the read
    p.x = px + 300; p.y = py + 200;
    const w3 = boss(px - 400, py - 300, 1);
    w3.cds = { seam: CFG.warden.cooldowns.seam };
    w3.seam = { x1: p.x - perx * L, y1: p.y - pery * L, x2: p.x + perx * L, y2: p.y + pery * L, w: sm.width, hit: false };
    w3.state = 'seamFlash'; w3.stateT = sm.flash; // declared mid-burn
    p.x += udx * (edge + 5); p.y += udy * (edge + 5); // just outside the band
    const hpA = p.hp;
    step();
    assert(p.hp === hpA, `Y: seam — just outside the drawn band (${(edge + 5).toFixed(1)}px) you owe nothing (the hit test is a half-width, edge ${edge.toFixed(1)}px)`);
    gx();
    step(); // the previous boss's death resolves before the read
    p.x = px + 300; p.y = py + 200;
    const w4 = boss(px - 400, py - 300, 1);
    w4.cds = { seam: CFG.warden.cooldowns.seam };
    w4.seam = { x1: p.x - perx * L, y1: p.y - pery * L, x2: p.x + perx * L, y2: p.y + pery * L, w: sm.width, hit: false };
    w4.state = 'seamFlash'; w4.stateT = sm.flash; // declared mid-burn
    p.x += udx * (edge - 5); p.y += udy * (edge - 5); // just inside the band
    const hpB = p.hp;
    step();
    assert(p.hp < hpB, 'Y: seam — just inside the band you owe the burn (the old full-width test would have hit 25px further out)');
  }

  // --- pursuit: THE CAVE SENDS HUNTERS -----------------------------------
  // The homing orbs (n 2, b59.142) leave the Warden on a cast and chase
  // you. Outrun them in a straight line (195 vs 290) — but they turn
  // (2.4 rad/s), and the rim is a wall.
  {
    gx();
    const pu = CFG.warden.acts.pursuit;
    const w = boss(px - 500, py - 400, 1);
    w.cds = { pursuit: CFG.warden.cooldowns.pursuit };
    w.state = 'pursuitSpawn'; w.stateT = 0.6 + pu.stagger * (pu.n - 1);
    w.pursuitLeft = pu.n; w.pursuitT = 0.01; // the cast is spent: the first hunter leaves this step
    run(w, 'pursuitSpawn', 150);
    const orbs = g.enemyProjectiles.filter((q) => q.pursuit);
    assert(orbs.length === pu.n, `Y: pursuit — the cast leaves ${pu.n} hunters (${orbs.length})`);
    assert(orbs.every((q) => q.boss && Math.abs(q.dmg - w.dmg * pu.dmgMul) < 0.01 && q.life <= pu.life),
      'Y: pursuit — the hunters carry tier dmg × the dial, on a fuse');
    assert(w.state === 'chase' && w.cds.pursuit > 0, 'Y: pursuit — the fight resumes, the cooldown sits down');
    // homing: keep speed, TURN toward the player at the capped rate
    const orb = orbs[0];
    const a0 = Math.atan2(orb.vy, orb.vx);
    const ta = Math.atan2(p.y - orb.y, p.x - orb.x);
    let da = ta - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    if (Math.abs(da) > 1e-9) {
      updateEProj(orb, g, 1 / 60);
      const a1 = Math.atan2(orb.vy, orb.vx);
      const cs = Math.hypot(orb.vx, orb.vy);
      assert(Math.abs(cs - pu.speed) < 1e-6, 'Y: pursuit — the hunters keep their speed (outrunnable in a straight line)');
      const cap = pu.turn / 60;
      const moved = Math.min(cap, Math.abs(da)) * Math.sign(da);
      assert(Math.abs((a1 - a0) - moved) < 1e-6, `Y: pursuit — they turn toward you at the capped ${pu.turn} rad/s (the rim is the wall)`);
    } else {
      updateEProj(orb, g, 1 / 60);
      assert(Math.abs(Math.hypot(orb.vx, orb.vy) - pu.speed) < 1e-6, 'Y: pursuit — the hunters keep their speed');
    }
  }

  // b59.142 (player, on the test/pursuit.html capture: "In the many runs
  // I've done I've only ever see it do 2. I think 2 is fine, but it should
  // be on purpose"): the REAL cast path. n is 2 by design, and this pin
  // runs the actual verb roll (every other phase-1 verb sat out on
  // cooldown, so the weighted roll's only candidate is pursuit) into the
  // actual cast setup in entities.js — real stateT window, real
  // pursuitT=0.6. Why the pin exists: the window used to be zero-margin
  // (0.6 + stagger×(n−1) — the last hunter due on the SAME frame the
  // window ends), and float drift (inexact 1/60; stateT 1.3 vs pursuitT
  // 0.6/0.35 — two subtraction histories) flipped the state to chase one
  // frame early, silently dropping the final hunter (the capture's trail:
  // stateT 0.02 / pursuitT 0.03 on the last pursuitSpawn frame, then
  // chase with pursuitLeft still 1 — the "I've only ever seen 2"). The
  // window now carries one stagger of margin; the count must be exact.
  {
    gx();
    const puR = CFG.warden.acts.pursuit;
    const wR = boss(px - 500, py - 400, 1);
    wR.arch = 1;
    wR.cds = { charge: 9, radial: 9, summon: 9, sweep: 9, seam: 9, unravel: 9 }; // every other phase-1 verb sits out
    wR.state = 'chase';
    wR.stateT = 0; // the roll happens now
    let guard = 0;
    while (wR.state !== 'pursuitSpawn' && guard++ < 30) step();
    assert(wR.state === 'pursuitSpawn', `Y: b59.142 — the roll cast the hunters (state ${wR.state})`);
    run(wR, 'pursuitSpawn', 200);
    assert(wR.pursuitLeft === 0, `Y: b59.142 — the real cast leaves ALL ${puR.n} hunters (pursuitLeft=${wR.pursuitLeft})`);
    assert(g.enemyProjectiles.filter((q) => q.pursuit).length === puR.n, `Y: b59.142 — all ${puR.n} hunters are in the air`);
    // b59.143: the FLANK — one hunter exits left of the Warden→player
    // axis, the other right (opposite sides, lead random per cast).
    // Their homing arcs curve TOWARD the axis and never cross it (the
    // turn rate chases the target angle and dies as it aligns), so the
    // side is stable for the whole flight — the pincer the player dodges.
    {
      const ax = p.x - wR.x, ay = p.y - wR.y;
      const side = (q) => Math.sign((q.x - wR.x) * ay - (q.y - wR.y) * ax);
      const sides = g.enemyProjectiles.filter((q) => q.pursuit).map(side);
      assert(sides.length === puR.n && sides.every((s) => s !== 0),
        `Y: b59.143 — both hunters are off the axis (${sides.join('/')})`);
      assert(sides[0] !== sides[1],
        `Y: b59.143 — the hunters flank: one left, one right of the Warden→player line (${sides.join('/')})`);
    }
  }

  // b59.133 (player: "kill the wardens homing attack projectiles on
  // warden death"): the WARDEN IS GONE — its hunters are too.
  {
    const { g: gY2 } = makeGame();
    gY2.start();
    const pY = gY2.player;
    pY.maxHp = 1e6; pY.hp = 1e6; pY.stats.damage = 0; pY.stats.presence = 0; pY.stats.overload = 0; pY.xpNext = 1e9;
    const w2 = makeEnemy('warden', pY.x - 500, pY.y - 400, 1);
    w2.maxHp = 1e9; w2.hp = 1e9; w2.phase = 1;
    gY2.enemies.push(w2);
    const pu2 = CFG.warden.acts.pursuit;
    for (const a of [0, 1]) spawnEProj(gY2, w2.x, w2.y, a, { speed: pu2.speed, radius: pu2.radius, dmg: w2.dmg * pu2.dmgMul, life: pu2.life, color: w2.color, boss: true, pursuit: true });
    const live = () => gY2.enemyProjectiles.filter((q) => q.pursuit && !q.dead).length;
    assert(live() === 2, 'Y: b59.133 — the hunters are live while the Warden lives');
    gY2.damageEnemy(w2, 1e9); // the kill: the Warden falls
    assert(live() === 0, `Y: b59.133 — the Warden falls, its hunters die with it (${live()} left)`);
  }

  // --- b59.82: the heart is CUT -------------------------------------------
  // It was a second "ring crosses the room" beside the shockwave (both
  // live in the d10+ endgame). The verb, its state, its wave and its
  // cooldown are gone from the sim — pinned here so it stays gone.
  assert(!CFG.warden.acts.heart, 'Y: b59.82 — the heartbeat is cut from the acts table');
  assert(!CFG.warden.cooldowns.heart, 'Y: b59.82 — the heartbeat cooldown is cut');
  {
    gx();
    const w = boss(px - 300, py, 3);
    run(w, 'chase', 10);
    assert(w.state !== 'heartMark' && g.heartWave === undefined || !g.heartWave, 'Y: b59.82 — no heart state or wave exists in the sim');
  }

  // --- b59.84: the radial's phase scaling — the VOLLEY --------------------
  // rings = 1 + phase (1→4), 1.0s apart, each rotated half a shot-gap
  // (+10°), life 3.2 + 0.4 × phase (range 480 → 660px). The Warden KEEPS
  // CHASING: each ring fires from wherever it is when it comes due.
  {
    assert(CFG.warden.radialRingsPerPhase === 1 && CFG.warden.radialRingGap === 1.0 && CFG.warden.radialLifePerPhase === 0.4,
      'Y: b59.84 — the radial volleys: +1 ring per phase, 1.0s between rings, +0.4s life per phase');
    // phase 0 = the old single 18-shot burst, byte-identical
    gx();
    const w0 = boss(px - 400, py, 0);
    w0.cds = { radial: CFG.warden.cooldowns.radial };
    w0.state = 'radial'; w0.stateT = 0.2;
    run(w0, 'radial', 30);
    assert(g.enemyProjectiles.length === CFG.warden.radialShots, `Y: b59.84 — phase 0 is the old single burst (${g.enemyProjectiles.length} proj)`);
    assert(w0.ringLeft === 0 && w0.state === 'chase', 'Y: b59.84 — phase 0 queues no pending rings');
    // phase 3: 4 rings — ring 1 now, 3 queued, +10° each, 1.0s apart
    gx();
    const w3 = boss(px - 400, py, 3);
    w3.cds = { radial: CFG.warden.cooldowns.radial };
    w3.state = 'radial'; w3.stateT = 0.2;
    run(w3, 'radial', 30);
    assert(w3.ringLeft === 3 && g.enemyProjectiles.length === CFG.warden.radialShots,
      `Y: b59.84 — phase 3 fires ring 1 and queues 3 more (${g.enemyProjectiles.length} proj, ${w3.ringLeft} pending)`);
    assert(Math.abs(w3.ringRot - Math.PI / CFG.warden.radialShots) < 1e-9,
      'Y: b59.84 — the next ring sits half a shot-gap off (+10°, the spin is visible)');
    assert(Math.abs(w3.ringLife - (3.2 + 3 * CFG.warden.radialLifePerPhase)) < 1e-9,
      'Y: b59.84 — the phase-3 rings live 4.4s (range 660px: the desperate Warden reaches across the room)');
    w3.stateT = 5; // hold the rest clock: the assert is the volley, not the next verb
    let guard = 0;
    while (w3.ringLeft > 2 && guard++ < 90) step();
    assert(g.enemyProjectiles.length === 2 * CFG.warden.radialShots,
      `Y: b59.84 — ring 2 came due ~1.0s later, from wherever the Warden chased to (${g.enemyProjectiles.length} proj)`);
    assert(Math.abs(w3.ringRot - 2 * Math.PI / CFG.warden.radialShots) < 1e-9, 'Y: b59.84 — ring 2 rotated another +10°');
  }

  // --- b59.84: the summon's phase scaling — the CALL CONVERTS -------------
  // motes → spitters → husks by the Warden's HP phase; a kind not yet
  // unlocked by run-time (husk 90s / spitter 140s) falls back to motes.
  {
    const sk = CFG.warden.summonPhaseKinds;
    assert(sk.length === 3 && sk[0] === 'mote' && sk[1] === 'spitter' && sk[2] === 'husk',
      'Y: b59.84 — the summon converts motes → spitters → husks by phase');
    gx();
    const t0 = g.time; g.time = 200; // past both unlocks (husk 90s, spitter 140s)
    const w1 = boss(px - 400, py, 1);
    w1.cds = { summon: CFG.warden.cooldowns.summon };
    w1.state = 'summon'; w1.stateT = 0.3;
    run(w1, 'summon', 30);
    const spitters = g.enemies.filter((e) => e.kind === 'spitter').length;
    assert(spitters === CFG.warden.summon, `Y: b59.84 — phase 1's call is ${CFG.warden.summon} spitters (${spitters})`);
    gx();
    g.time = 200;
    const w2 = boss(px - 400, py, 2);
    w2.cds = { summon: CFG.warden.cooldowns.summon };
    w2.state = 'summon'; w2.stateT = 0.3;
    run(w2, 'summon', 30);
    const husks = g.enemies.filter((e) => e.kind === 'husk').length;
    assert(husks === CFG.warden.summon, `Y: b59.84 — phase 2+'s call is ${CFG.warden.summon} husks (${husks})`);
    gx();
    g.time = 10; // before the spitter's 140s unlock — motes fill the batch
    const w1b = boss(px - 400, py, 1);
    w1b.cds = { summon: CFG.warden.cooldowns.summon };
    w1b.state = 'summon'; w1b.stateT = 0.3;
    run(w1b, 'summon', 30);
    const motes = g.enemies.filter((e) => e.kind === 'mote').length;
    assert(motes === CFG.warden.summon, `Y: b59.84 — before the spitter unlock the batch falls back to motes (${motes})`);
    g.time = t0;
  }

  // --- sap: b59.169 rework — the RED MOTE (kills roll for one; it knits
  //     and pays its XP; plain motes never knit) ---------------------------
  {
    assert(!('lifesteal' in p.stats), 'Y: sap — the lifesteal stat is gone from the sim');
    const sap = MUTATIONS.find((m) => m.id === 'leech');
    assert(sap && /red/i.test(sap.desc), 'Y: sap — the card is the red-mote drop now (mote text, no lifesteal)');
    // The dials (player's curve): no card = no chance; L1 10% / 1 HP; each
    // level +5% / +1 HP; the cap at L5 is 30% / 5 HP.
    p.stats.hpMoteLvl = 0;
    assert(g.hpMoteChance() === 0 && g.hpMoteHeal() === 0, 'Y: sap — before the card: no chance of a red mote, no heal');
    for (let lvl = 1; lvl <= 5; lvl++) {
      p.stats.hpMoteLvl = lvl;
      assert(Math.abs(g.hpMoteChance() - 0.05 * (lvl + 1)) < 1e-9 && g.hpMoteHeal() === lvl,
        `Y: sap — level ${lvl}: ${(5 * (lvl + 1))}% chance, ${lvl} HP per red mote (b59.169)`);
    }
    // The card applies per pick (the level IS the dial — replay-safe).
    p.stats.hpMoteLvl = 0;
    sap.apply(g); sap.apply(g);
    assert(p.stats.hpMoteLvl === 2, 'Y: sap — two picks = level 2 (15% / 2 HP)');
    // The red mote knits on pickup — the level's HP, whatever its worth —
    // and its XP still lands (gainXp runs the value on the same pickup).
    gx();
    p.hp = 500;
    g.motes.length = 0;
    const rm = makeMote(p.x, p.y, 8); rm.hp = 1;
    g.motes.push(rm);
    const xp0 = p.xp, hp0 = p.hp;
    step();
    assert(Math.abs((p.hp - hp0) - 2) < 1e-9, `Y: sap — a red mote knits ${p.stats.hpMoteLvl} HP (level 2 — an 8-worth mote is not worth 8× the heal)`);
    assert(p.xp === xp0 + 8, 'Y: sap — the red mote still pays its XP (8-worth = 8)');
    // A plain mote never knits — the red mote is the heal.
    p.hp = 500;
    g.motes.length = 0;
    g.motes.push(makeMote(p.x, p.y, 1));
    const hp1 = p.hp;
    step();
    assert(p.hp === hp1, 'Y: sap — a plain mote heals nothing (only the red one knits)');
  }

  // --- b59.42: ONE mote per kill, carrying the full worth ---------------
  {
    gx();
    g.motes.length = 0;
    const husk = makeEnemy('husk', p.x + 400, p.y + 300, 1);
    g.enemies.push(husk);
    g.update(1 / 60); // let it settle into the sim, then kill it
    g.motes.length = 0;
    g.damageEnemy(husk, 1e9);
    assert(g.motes.length === 1, `Y: single-mote — one kill drops exactly ONE mote (got ${g.motes.length})`);
    assert(g.motes[0].value === CFG.creatures.husk.xp, `Y: single-mote — it carries the enemy's full worth (${g.motes[0].value} = husk xp)`);
    assert(!g.motes[0].relight, 'Y: single-mote — it is a NORMAL mote (no relight paint)');
  }

  checkState(g);
  console.log('Y room verbs | the kiting-range answer: the drop lands under your feet (phase 3 walks a touching chain, b59.131), seam/pursuit land from anywhere (all told, all dodgeable), the Warden presses harder (rest 1.1–1.9s) and the early gates are events (the b59.131 staircase: 5k / 10k / 32k / 68k / 94k / …) — the heart is CUT (b59.82) + sap mends off the light');
}

// --- Z: run records (b59.47) — names, titles, the top-5 list --------------
{
  // The player's rule: CLEARING depth 10/15/20 earns the title — clearing
  // depth N means passing its portal, i.e. being ON depth N+1.
  assert(cleared(1) === 0 && cleared(11) === 10 && cleared(21) === 20, `Z: being on depth N has cleared N-1 (${cleared(11)}/${cleared(21)})`);
  assert(!titleForDepth(1) && !titleForDepth(10), 'Z: death on depth 10 has cleared 9 — no title yet');
  assert(titleForDepth(11) && titleForDepth(11).id === 'dweller', 'Z: clear 10 → Depths Dweller (death on 11)');
  assert(titleForDepth(15) && titleForDepth(15).id === 'dweller', 'Z: death on 15 has cleared 14 — still Dweller');
  assert(titleForDepth(16) && titleForDepth(16).id === 'master', 'Z: clear 15 → Depths Master (death on 16)');
  assert(titleForDepth(20) && titleForDepth(20).id === 'master', 'Z: death on 20 has cleared 19 — the Reaper needs all 20');
  assert(titleForDepth(21) && titleForDepth(21).id === 'reaper', 'Z: clear all 20 → Depths Reaper (death on 21)');
  assert(titleForDepth(40) && titleForDepth(40).id === 'reaper', 'Z: past the campaign the summit title holds');
  // b59.110: the ceremony is owed by the RUN, not the ledger — every run
  // that clears a threshold plays its title moment (the b59.47
  // first-time-only gate is cut; re-earns and lower runs play too).
  assert(titleForDepth(5) === null, 'Z: no title, no ceremony');
  assert(titleForDepth(11) && titleForDepth(11).id === 'dweller', 'Z: a depth-11 death is owed its ceremony, every time');
  assert(titleForDepth(16) && titleForDepth(16).id === 'master', 'Z: a re-earned Master plays its moment again');
  // the name: letters only (case kept), max 12, empty stays empty.
  assert(sanitizeName('Arthu') === 'Arthu', 'Z: a clean name passes');
  assert(sanitizeName('Deep Diver!') === 'DeepDiver', 'Z: spaces and specials are stripped');
  assert(sanitizeName('a'.repeat(30)) === 'a'.repeat(12), 'Z: 12 letters is the cap');
  assert(sanitizeName('') === '' && sanitizeName(null) === '' && sanitizeName('!!!') === '', 'Z: nothing left, nothing saved');
  // the list (b59.125): top 5 by DEPTH, then TIME — faster to the same
  // depth wins, deeper beats slower. The score column is gone.
  let L = [];
  for (let i = 1; i <= 7; i++) L = insertScore(L, { name: 'N' + i, title: null, depth: i, time: 100, ts: i });
  assert(MAX_SCORES === 5 && L.length === MAX_SCORES, `Z: the list keeps ${MAX_SCORES} rows (got ${L.length})`);
  assert(L[0].depth === 7 && L[4].depth === 3, `Z: sorted by depth, the tail drops (${L[0].depth}..${L[4].depth})`);
  L = insertScore(L, { name: 'low', title: null, depth: 1, time: 1, ts: 8 });
  assert(L.length === 5 && L.every((e) => e.depth >= 3), 'Z: a depth below the floor never lands (even at a fast time)');
  L = insertScore(L, { name: 'faster', title: null, depth: 7, time: 50, ts: 9 });
  assert(L[0].name === 'faster' && L.length === 5, 'Z: same depth, faster time takes the top row');
  L = insertScore(L, { name: 'deeper', title: 'Depths Dweller', depth: 11, time: 99999, ts: 10 });
  assert(L[0].name === 'deeper', 'Z: a deeper run takes the top even at a slow time');
  // the menu door (b59.47 player flow): only a FINISHED run retires to
  // the title screen; a live run keeps running.
  const gz = new Game();
  gz.start();
  gz.toTitle();
  assert(gz.mode === 'playing', 'Z: toTitle never yanks a LIVE run back to the menu');
  gz.mode = 'gameover';
  gz.toTitle();
  assert(gz.mode === 'title', 'Z: a finished run retires to the menu (the PLAY / HIGH SCORES doors)');
  console.log('Z run records | the title thresholds (clear 10/15/20), the every-earned-title ceremony (b59.110), the name rule, the top-5 list, the menu door — all asserted');
}

// --- AA: debug mode (b59.104) — the run tracker + the copyable report -----
// The tracker rides the sim's real events (start / boss / bossdown /
// descend / gameover) and polls the level; the report is the plain-text
// block the ?debug panel prints on the end screen. Pin the SHAPE of that
// block: a Warden fight gets a duration, each world a span, the route a
// line, and a surfaced run reads SURFACED (not "died").
{
  const dt = 1 / 60;
  const { g } = makeGame();
  const tr = createDebugTracker(g);
  // In-progress: a started run with no gameover yet is "in progress".
  g.start();
  const p = g.player;
  p.maxHp = 1e6; p.hp = 1e6; p.xpNext = 1e9;
  for (let i = 0; i < 60; i++) { g.update(dt); tr.tick(); } // ~1s of run
  assert(tr.report().includes('(run in progress)'), 'AA: a live run reports in-progress');
  // Levels are a state the tracker polls: bump the player, tick, and the
  // times land at the run clock.
  p.level = 3;
  tr.tick();
  assert(tr.data.levels.length === 2 && tr.data.levels[0].lv === 2 && tr.data.levels[1].lv === 3, `AA: two level-ups recorded (got ${tr.data.levels.length})`);
  assert(tr.report().includes('LV2 ') && tr.report().includes('LV3 '), 'AA: b59.177 — the mid-run report carries the log tables (COPY LOG copies what the run has so far, not just "(run in progress)")');
  // A real Warden fight: the heartbeat's own door spawns it, a big hit kills it.
  g.depthTimer = CFG.depth.every - 0.01;
  g.update(dt);
  assert(g.bossAlive(), 'AA: the debug spawn door (depthTimer at the mark) spawns the Warden');
  const w0 = tr.data.wardens[0];
  assert(w0 && w0.theme === 'neon' && w0.depth === 1 && w0.end == null, 'AA: the fight opens on spawn (theme/depth stamped, not yet closed)');
  for (let i = 0; i < 90; i++) { g.update(dt); tr.tick(); } // 1.5s of fight before the killing blow
  g.damageEnemy(g.enemies.find((e) => e.boss && !e.dead), 1e9);
  assert(w0.end != null && w0.end > w0.start, `AA: the fight closes on the kill (start ${w0.start.toFixed(1)} → ${w0.end == null ? '—' : w0.end.toFixed(1)})`);
  // A real descent: the Warden's death opened the fork; walk the first gate.
  assert(g.portals.length >= 1, 'AA: the Warden death opened the fork');
  const theme2 = g.portals[0].theme;
  g.descendPortal(g.portals[0]);
  for (let i = 0; i < 30; i++) { g.update(dt); tr.tick(); }
  assert(g.theme === theme2 && g.depth === 2, `AA: the debug descent walked the real flow (d2 ${g.theme})`);
  const [wA, wB] = tr.data.worlds;
  assert(wB.theme === theme2 && wB.depth === 2, 'AA: the second world span opened on the descent');
  assert(Math.abs(wA.end - wB.start) < 1e-6, 'AA: the world spans are contiguous (no gap at the gate)');
  // The end: a death, and the copyable block.
  g.die();
  const rep = tr.report();
  assert(rep.includes('DEEP DIMENSIONS — RUN REPORT'), 'AA: the report header');
  assert(rep.includes('result: died'), 'AA: a death run reads "died"');
  assert(rep.includes('LV2 ') && rep.includes('LV3 '), 'AA: the level times are in the block');
  assert(rep.includes('#1  Neon Cave  d1  fight'), 'AA: the Warden fight line (world, depth, fight)');
  assert(rep.includes(placeName(theme2) + '  d2  '), 'AA: the second world span is in the block');
  assert(tr.data.worlds.every((w) => w.end != null), 'AA: the final world span is closed at death');
  // A surfaced run (the b59.103 finale) reads SURFACED, and the route ends on The Surface.
  const g2 = new Game(); g2.setCamera(1280, 720);
  const tr2 = createDebugTracker(g2);
  g2.start();
  g2.surface();
  // b59.170: the surface is a WALK — run it to the end (the gameover event
  // fires at the walk's end) before the report can read the result.
  let guard2 = 0;
  while (g2.mode === 'surfacing' && guard2++ < 1200) { g2.update(dt); tr2.tick(); } // b59.174: the ceremony is 14s (840 frames) — the old 400 predated the white hold
  const r2 = tr2.report();
  assert(r2.includes('result: SURFACED'), 'AA: the finale run reads SURFACED (never "died")');
  assert(r2.includes('The Surface'), 'AA: the route line ends on The Surface');
  console.log('AA debug report | the run tracker rides the real events, the report block carries the level times / Warden fights / world spans / the surfaced read — all asserted');
}

// ---------------------------------------------------------------------------
// BB: the auto-save (b59.113) — the pick log REPLAYS the build into a
// freshly started game, the route and scalars restore, and a corrupted or
// stale blob is discarded, never loaded.
{
  const { g: g9 } = makeGame();
  g9.start();
  // A known build, picked through the REAL pick paths (the log records them).
  const pick = (id, n) => {
    const m = MUTATIONS.find((x) => x.id === id);
    for (let i = 0; i < n; i++) {
      g9.pendingLevels = 1; g9.levelUpOptions = [m]; g9.mode = 'levelup';
      g9.chooseMutation(0);
      if (g9.mode === 'apex') { g9.chooseApex(0); break; } // the 8th pick is the branch
    }
  };
  pick('crit', 8);   // an apexed card: 7 increments + the branch (b59.151: was beam — it went passive)
  pick('beam', 5);   // a passive stack (b59.151: Focal Beam, the 5th pick just applies)
  pick('rapid', 2);  // a passive stack
  pick('split', 1);  // a plain stat pick
  g9.pendingLevels = 0; g9.mode = 'deepchoice';
  g9.deepOffer = [DEEP_CARDS.find((c) => c.id === 'simulacrum')];
  g9.chooseDeep(0);  // the deep: a rule-inversion with its own apply (the echo)
  assert(g9.picks.length === 17, `BB: the pick log holds every pick (${g9.picks.length} — b59.151: +beam-5 passive)`);
  // The run's scalars, as a live run that has descended and taken some hits.
  const p9 = g9.player;
  g9.depth = 3; g9.theme = 'frost'; g9.worldPath = ['neon', 'candy', 'frost'];
  g9.depthTime = 1234; g9.time = 300; g9.kills = 40; g9.wardensDown = 2;
  p9.hp = 37; p9.level = 4;
  { let x9 = CFG.xp.basePerLevel; for (let L = 1; L < p9.level; L++) x9 = Math.floor(x9 + Math.max(CFG.xp.minStep, x9 * (CFG.xp.growth - 1))); p9.xpNext = x9; } // the real level-4 need (b59.116: the floored curve — QA P2: the old closed form is retired)
  p9.xp = p9.xpNext - 4; // below the bar, as any live level-4 run is (xp >= xpNext would level up on frame one)
  const blob = g9.serializeRun();
  const stamped = { ...blob, build: 'b59.113' }; // main.js stamps the build
  assert(Game.validateRunSave(stamped, 'b59.113'), 'BB: a valid save passes the shape check');
  assert(!Game.validateRunSave(blob, 'b59.113'), 'BB: an unstamped blob is discarded');
  assert(!Game.validateRunSave({ ...stamped, build: 'b59.112' }, 'b59.113'), 'BB: a stale-build blob is discarded (never corrupted)');
  assert(!Game.validateRunSave({ ...stamped, depth: 99 }, 'b59.113'), 'BB: an out-of-range depth is discarded');
  assert(!Game.validateRunSave({ ...stamped, picks: 'nope' }, 'b59.113'), 'BB: a wrong-shape picks is discarded');
  assert(!Game.validateRunSave({ ...stamped, maxHp: 0 }, 'b59.113'), 'BB: a dead pool is discarded');
  // The round-trip: a FRESH run restored from the blob equals the live one.
  const { g: g10 } = makeGame();
  g10.start();
  g10.restoreRun(stamped);
  assert(g10.depth === 3 && g10.theme === 'frost' && g10.worldPath.join() === 'neon,candy,frost',
    'BB: the route restores (depth, theme, worldPath)');
  assert(g10.depthTime === 1234 && g10.time === 300 && g10.kills === 40 && g10.wardensDown === 2,
    'BB: the run scalars restore (depthTime/time/kills/wardensDown — the score is gone, b59.125)');
  const p10 = g10.player;
  assert(p10.maxHp === p9.maxHp && p10.hp === 37 && p10.level === 4 && p10.xp === p9.xp && p10.xpNext === p9.xpNext,
    `BB: the body restores (hp ${p10.hp}/${p10.maxHp}, lv ${p10.level})`);
  assert(g10.mutCount.crit === 8 && g10.apexChosen.crit === g9.apexChosen.crit,
    'BB: the apexed card restores at max with its chosen branch');
  assert(g10.mutCount.beam === 5 && g10.apexChosen.beam === undefined,
    'BB: the passive (beam, b59.151) restores at its max-5 with no branch');
  let statsSame = true;
  for (const k of Object.keys(p9.stats)) if (p10.stats[k] !== p9.stats[k]) { statsSame = false; break; }
  assert(statsSame, 'BB: every stat the replay produces equals the live run');
  assert(p10.echo && p10.echo.alive && p10.echo.hp === p9.echo.hp && p10.echo.maxHp === p9.echo.maxHp,
    'BB: the echo (Simulacrum) restores with its own pool');
  assert(g10.beaconTint() === g9.beaconTint(), 'BB: the build identity (beacon tint) restores');
  // The resumed run keeps RUNNING: a frame ticks without throwing.
  g10.update(1 / 60);
  assert(g10.mode === 'playing', 'BB: the resumed run is live and playing');
  console.log('BB run save   | the pick log replays the build, the route restores, stale/corrupt blobs are discarded — all asserted');
}

// --- CC: b59.117 device folds — the phase read moves off-screen, homing
//       bolts yield their Pareto dominance, and the enrage converges -----
{
  // 1) The homing bolt: HALF a shot's damage by default (b59.117 player —
  //    "so not Pareto dominating the other projectile increases"); the
  //    Hunter apex restores it to full (its "double" is off the half base).
  {
    const { g: gh } = makeGame();
    gh.start();
    const ph = gh.player;
    ph.maxHp = 1e6; ph.hp = 1e6; ph.xpNext = 1e9;
    ph.stats.fireRate = 0; // hermetic: no auto-fire (the manual salvo is the only shot)
    const target = makeEnemy('mote', ph.x + 80, ph.y, 1);
    target.hp = 1e9; target.maxHp = 1e9; target.speed = 0;
    gh.enemies.push(target);
    gh.projectiles.length = 0;
    gh.fireSalvo(target);
    const plain = gh.projectiles[0].dmg;
    ph.stats.seeker = 1;
    gh.projectiles.length = 0;
    gh.fireSalvo(target);
    const bolt = gh.projectiles.find((q) => q.seeker);
    assert(bolt && Math.abs(bolt.dmg - plain * 0.5) < 0.01, `CC: the homing bolt is HALF a shot's damage (${bolt ? bolt.dmg.toFixed(1) : 'n/a'} vs plain ${plain.toFixed(1)})`);
    gh.apexChosen.seeker = 'hunter';
    gh.projectiles.length = 0;
    gh.fireSalvo(target);
    const hbolt = gh.projectiles.find((q) => q.seeker);
    assert(hbolt && Math.abs(hbolt.dmg - plain) < 0.01, `CC: the Hunter apex restores the bolt to FULL (${hbolt ? hbolt.dmg.toFixed(1) : 'n/a'} = the plain bolt)`);
  }
  // 2) The phase read moves OFF the screen (device: the flash + glitch
  //    voice read as player damage): neither the 75/50/25 weight beat nor
  //    the phase shift flashes the screen; the shift fires the body pulse
  //    (render-side) that replaces them.
  {
    const { g: gp } = makeGame();
    gp.start();
    const pp = gp.player;
    pp.maxHp = 1e6; pp.hp = 1e6; pp.xpNext = 1e9;
    const wp = makeEnemy('warden', pp.x + 100, pp.y, 1);
    wp.maxHp = 1e9; wp.hp = 1e9; wp.state = 'chase'; wp.stateT = 5;
    wp.baseDmg = wp.dmg; wp.baseSpeed = wp.speed; wp.phase = 0; wp.phaseFrac = 1;
    wp.phaseThs = [0.5]; // a 2-phase fight (d6-8)
    gp.enemies.push(wp);
    gp.flashA = 0;
    gp.damageEnemy(wp, 0.26 * wp.maxHp); // 100% → 74%: crosses the 75% weight beat only
    assert(gp.flashA === 0, `CC: the 75% weight beat flashes NO screen (flashA ${gp.flashA})`);
    gp.flashA = 0;
    gp.damageEnemy(wp, 0.26 * wp.maxHp); // 74% → 48%: crosses the 50% phase threshold
    assert(wp.phase === 1 && wp.phasePulse > 0, `CC: the shift fires the body pulse (phase ${wp.phase}, pulse ${wp.phasePulse.toFixed(2)})`);
    assert(gp.flashA === 0, `CC: the phase shift flashes NO screen (flashA ${gp.flashA})`);
  }
  // 3) THE BREAKDOWN (FE act on b59.116): past the enrage mark the Warden
  //    takes growing damage — the dragging fight converges, capped.
  {
    const { g: gb } = makeGame();
    gb.start();
    const pb = gb.player;
    pb.maxHp = 1e6; pb.hp = 1e6; pb.xpNext = 1e9;
    gb.glow = 0; gb.overdrive = false; // hermetic: the ×1.2 OVERDRIVE line must not ride the pin
    const wb = makeEnemy('warden', pb.x + 100, pb.y, 1);
    wb.maxHp = 1e9; wb.hp = 1e9; wb.state = 'chase'; wb.stateT = 5;
    wb.baseDmg = wb.dmg; wb.baseSpeed = wb.speed; wb.phase = 0;
    gb.enemies.push(wb);
    wb.enraged = true; wb.enrageMul = 1; // b59.123: dmgMul retired — the taken-side pin only needs the flag (the dealt-side mirror is Case V's)
    wb.fightT = CFG.warden.enrage.at + 20;
    const hp0 = wb.hp;
    gb.damageEnemy(wb, 100);
    const want1 = 100 * (1 + CFG.warden.enrage.breakPer10 * 2); // 20s over → +30%
    assert(Math.abs((hp0 - wb.hp) - want1) < 0.01, `CC: the breakdown — 20s over the mark the Warden takes +${CFG.warden.enrage.breakPer10 * 200}% (${(hp0 - wb.hp).toFixed(1)} vs ${want1})`);
    wb.fightT = CFG.warden.enrage.at + 200;
    const hp1 = wb.hp;
    gb.damageEnemy(wb, 100);
    const want2 = 100 * CFG.warden.enrage.breakCap; // the cap
    assert(Math.abs((hp1 - wb.hp) - want2) < 0.01, `CC: the breakdown caps at ×${CFG.warden.enrage.breakCap} (${(hp1 - wb.hp).toFixed(1)} vs ${want2})`);
  }
  console.log('CC b59.117 folds | homing bolt half (Hunter full), the phase read off-screen (no screen flash, body pulse), the enrage breakdown converges (the mutual mirror is pinned in Case V) — all asserted');
}

// --- DD: b59.127 — the base dash hit is gone; Deep Slam's 50/50 ---------
{
  const { g } = makeGame();
  g.start();
  const p = g.player;
  p.maxHp = 100; p.hp = 100;
  g.glow = 0; g.overdrive = false; // hermetic: the ×1.2 OVERDRIVE line must not ride the pins (the run starts lit at 100)
  const mr = CFG.creatures.mote.radius;
  const inDash = (dy) => ({ x: p.x + p.radius + mr + 10, y: p.y + dy }); // 10 < 18: inside the dash's fixed reach
  const touching = (dy) => ({ x: p.x + p.radius + mr - 4, y: p.y + dy }); // overlap: body contact
  // 1) The base dash is a pure phase: a creature in reach takes no damage
  // (the 1.5× base hit, b59.127) and is not shoved (the body-check push,
  // b59.148) when phased through, and there is no hit flash on a body that
  // took nothing.
  p.stats.thorns = 0.9;
  const e1 = makeEnemy('mote', inDash(0).x, inDash(0).y, 1);
  e1.hp = 1e4; e1.maxHp = 1e4;
  g.enemies.length = 0; g.enemies.push(e1);
  p.dashActive = true; p.dashT = 0; p.dashHit = new Set(); p.dashBig = false;
  g.dashHit();
  assert(e1.hp === 1e4, 'DD: base dash — no contact damage (the 1.5× base hit is retired)');
  assert(e1.kbx === 0 && e1.kby === 0, 'DD: base dash — pure phase (b59.148: the body-check push is retired)');
  assert(!e1.hitFlash, 'DD: base dash — no hit flash on a body that took nothing');
  p.dashActive = false; p.dashT = 0; p.dashHit = null;
  // 2) The default dash still PHASES: without Deep Slam, body contact never
  // lands mid-dash — so Thorns (which reflects what lands) stays silent.
  p.invuln = 0.2; // a dashing body is "invulnerable" the same way (dashT + 0.02)
  const e2 = makeEnemy('mote', touching(0).x, touching(0).y, 1);
  e2.hp = 1000; e2.maxHp = 1000; e2.dmg = 40;
  g.enemies.length = 0; g.enemies.push(e2);
  p.dashActive = true; p.dashT = 0.2; p.dashHit = new Set();
  g.handleContacts();
  assert(p.hp === 100, 'DD: default dash — still invincible to body contact (no Deep Slam)');
  assert(e2.hp === 1000, 'DD: default dash — Thorns stays silent mid-dash (nothing lands)');
  p.dashActive = false; p.stats.thorns = 0;
  // 3) Deep Slam: the dashing body's i-frames are the 50/50 exchange —
  // contact lands, the player takes half, the creature takes the other.
  p.stats.deepSlam = 1;
  p.invuln = 0.2;
  const e3 = makeEnemy('mote', touching(0).x, touching(0).y, 1);
  e3.hp = 1000; e3.maxHp = 1000; e3.dmg = 40;
  g.enemies.length = 0; g.enemies.push(e3);
  p.dashActive = true; p.dashT = 0.2; p.dashHit = new Set();
  g.handleContacts();
  assert(p.hp === 100 - 20, 'DD: deep slam — the dashing body takes half of body contact');
  assert(e3.hp === 1000 - 20, 'DD: deep slam — the creature it touches takes the other half');
  p.dashActive = false;
  // 4) The Warden dive — the set piece: the exchange works on the boss
  // body too (its 12-base number, +0.2/depth, is the loudest in the game).
  p.hp = 100; p.hurtChain = 0;
  p.invuln = 0.2;
  const w = makeEnemy('mote', touching(0).x, touching(0).y, 1);
  w.hp = 1e6; w.maxHp = 1e6; w.dmg = 57.6; w.boss = true;
  g.enemies.length = 0; g.enemies.push(w);
  p.dashActive = true; p.dashT = 0.2; p.dashHit = new Set();
  g.handleContacts();
  assert(Math.abs(p.hp - (100 - 28.8)) < 1e-9, 'DD: deep slam — the Warden dive costs half its body number');
  assert(Math.abs(w.hp - (1e6 - 28.8)) < 1e-9, 'DD: deep slam — the Warden takes the other half');
  p.dashActive = false;
  // 5) The re-based apexes: Deadly Edge is the dash's own strike vs
  // below-half-HP (3× shot — a full-HP body is not the execution target);
  // Ember Dash while the furnace is lit (2× shot).
  p.stats.damage = 20;
  const e5 = makeEnemy('mote', inDash(0).x, inDash(0).y, 1);
  e5.hp = 1000; e5.maxHp = 1000;
  g.enemies.length = 0; g.enemies.push(e5);
  g.apexChosen.phase = 'deathedge';
  p.dashActive = true; p.dashT = 0; p.dashHit = new Set(); p.dashBig = false;
  g.dashHit();
  assert(e5.hp === 1000, 'DD: deadly edge — a full-HP creature is not the execution target');
  e5.hp = 400; // below half — now it is
  p.dashHit = new Set();
  g.dashHit();
  assert(e5.hp === 400 - 20 * 3, 'DD: deadly edge — 3× your shot vs below-half-HP');
  const e6 = makeEnemy('mote', inDash(0).x, inDash(0).y, 1); // e5 is cleared out; same slot
  e6.hp = 1000; e6.maxHp = 1000;
  g.enemies.length = 0; g.enemies.push(e6);
  g.apexChosen.phase = null;
  g.apexChosen.furnace = 'emberdash';
  p.maxHp = 100; p.hp = 49; // the furnace is lit (below half)
  p.dashHit = new Set();
  g.dashHit();
  assert(e6.hp === 1000 - 20 * 2, 'DD: ember dash — 2× your shot while the furnace is lit');
  g.apexChosen.furnace = null;
  p.dashActive = false; p.dashT = 0; p.dashHit = null;
  p.stats.thorns = 0; p.stats.deepSlam = 0;
  console.log('DD b59.127 dash rework | base dash no longer strikes (push stays, Thorns silent mid-dash), Deep Slam splits body contact 50/50 (Warden included), Deadly Edge 3× / Ember Dash 2× re-based — all asserted');
}

// --- SS: b59.128 — the siege is a short rate wall (2× for 6s, one kind) ---
{
  const { g } = makeGame();
  g.start();
  const d = g.director;
  d.warmup = 0; d.bossDownAt = 0; d.sieged = false;
  g.calmT = 0;
  const tuneSpawn = ((((CFG.themes.worlds[g.theme] || {}).tune) || {}).spawn) || 1;
  // the unboosted interval the sim would re-arm at right now (same math as
  // directorUpdate: 1.5 / rate / worldTune.spawn / depthEnv, floor-clamped)
  const unboosted = () => Math.min(Math.max(
    1.5 / (g.depthScale.rate * tuneSpawn) / depthEnv(g, d),
    CFG.spawn.intervalFloor), CFG.spawn.intervalMax);
  // 1) The trigger: at 55% of the window the wall lights — one shot per depth.
  g.depthTimer = CFG.rhythm.siegeAt * CFG.depth.every - 0.01;
  d.timer = 1e9; // pin the trigger without a trickle tick
  directorUpdate(d, g, 0.02);
  assert(d.sieged, 'SS: the siege fires once, at 55% of the window');
  assert(d.siegeT > 0 && d.siegeT <= CFG.rhythm.siegeDur, `SS: it lights a ${CFG.rhythm.siegeDur}s rate wall`);
  // 2) While the wall is up: every tick is ONE tanky kind (time is far past
  // every unlock → husks) and the tick re-arms at the boosted interval.
  g.time = 9999;
  g.enemies.length = 0;
  d.timer = 0;
  directorUpdate(d, g, 0.016);
  assert(g.enemies.length > 0, 'SS: the wall pours in while it is up');
  assert(g.enemies.every((e) => e.kind === 'husk'), 'SS: the wall is one tanky kind, not a mixed wave');
  assert(d.timer < 0.7 * unboosted(), `SS: the boosted tick re-arms faster (${d.timer.toFixed(3)}s < ${(0.7 * unboosted()).toFixed(3)}s, the unboosted floor)`);
  // 3) When the wall burns out, the normal interval is back.
  d.timer = 1e9;
  while (d.siegeT > 0) directorUpdate(d, g, 0.1);
  assert(d.siegeT <= 0, 'SS: the wall burns out after its duration');
  d.timer = 0;
  directorUpdate(d, g, 0.016);
  assert(d.timer >= 0.7 * unboosted(), `SS: after the wall the interval is back to normal (${d.timer.toFixed(3)}s)`);
  // 4) The cap stays sacred: a full field blocks the wall too.
  g.enemies.length = CFG.spawn.maxConcurrent;
  d.siegeT = CFG.rhythm.siegeDur; d.timer = 0;
  directorUpdate(d, g, 0.016);
  assert(g.enemies.length === CFG.spawn.maxConcurrent, 'SS: the wall cannot push past maxConcurrent');
  console.log('SS b59.128 siege rate wall | one-shot trigger at 55%, 6s of 2× one-kind pours, cap sacred — all asserted');
}

// --- LG: b59.172 the debug +LV is a REAL level ---------------------------
// The debug door's grant must be the WHOLE level step — level++, the xpNext
// curve, the queued pick — not a bare pendingLevels bump (device: the pick
// screen opened but the level never moved, so the per-level card ticks and
// the tracker's LEVELS table stayed frozen too).
{
  const { g } = makeGame();
  g.start();
  const p = g.player;
  const lv0 = p.level, next0 = p.xpNext;
  g.grantLevel(); // the debug +LV door's own path
  assert(p.level === lv0 + 1, `LG: grantLevel() is a REAL level (L${lv0} → L${p.level})`);
  assert(p.xpNext === Math.floor(next0 + Math.max(CFG.xp.minStep, next0 * (CFG.xp.growth - 1))),
    `LG: grantLevel() advances the xpNext curve (b59.116: ${next0} → ${p.xpNext})`);
  assert(g.pendingLevels === 1, 'LG: grantLevel() queues the card pick');
  // the XP-earned level takes the SAME step (checkLevel's loop body is the call)
  const { g: g3 } = makeGame();
  g3.start();
  const p3 = g3.player;
  const lv1 = p3.level, next1 = p3.xpNext;
  p3.xp = p3.xpNext + 5; // exactly one level's overflow, +5 carried
  g3.checkLevel();
  assert(p3.level === lv1 + 1, 'LG: an XP-earned level moves the level (same step)');
  assert(p3.xpNext === Math.floor(next1 + Math.max(CFG.xp.minStep, next1 * (CFG.xp.growth - 1))), 'LG: an XP-earned level advances the curve (same step)');
  assert(p3.xp === 5, 'LG: the level cost is the OLD xpNext (5 carried over, unchanged)');
  assert(g3.pendingLevels === 1, 'LG: an XP-earned level queues the pick (same step)');
  console.log('LG b59.172 | the debug +LV is a real level (level + curve + pick, XP path identical) — all asserted');
}

// --- SF: b59.170/174 THE SURFACE — the finale ceremony -------------------
// Surfacing is a WORLD the player walks OUT of, not a screen. surface() must
// NOT end the run: it starts mode='surfacing' (the cinematic), runs the
// b59.174 ceremony (WHITE 4s → FADE 2s with the surface music swelling in →
// the field empty until SPAWN → the 5s WALK), freezes at the walk's end, and
// only then emits the SAME gameover payload as before. The friend walks if
// the card was taken (dead or not); the echo walks if it's alive. The run's
// TIME is frozen for the whole clip. Every boundary is pinned at fixed dt
// (the zero-margin clock): the crossing frame must be EXACT.
{
  const { g, ev } = makeGame();
  g.start();
  g.depth = 20; // the finale
  g.player.stats.kin = 3;                 // the Friend card was taken
  g.player.echo = { alive: true };        // the echo is still up
  const t0 = g.time;
  g.surface();
  const SF = CFG.surface;
  const dt = 1 / 60;
  const spawnAt = SF.white + SF.spawn;
  const walkEnd = spawnAt + SF.walk;
  const finalT = walkEnd + SF.hold;
  assert(g.mode === 'surfacing', 'SF: surface() starts the ceremony (mode=surfacing), it does NOT end the run');
  assert(ev.gameover === null, 'SF: the gameover payload is NOT emitted until the walk ends');
  assert(g.surfacing && g.surfacing.hasFriend === true, 'SF: the friend walks (the card was taken)');
  assert(g.surfacing.hasEcho === true, 'SF: the echo walks (it is alive)');
  assert(g.surfacing.music === false, 'SF: at the threshold the music has not started (the white is silent but for the chime)');
  // 1) the WHITE hold → at t ≥ white the surface music starts (the fade's frame)
  let guard = 0;
  while (g.surfacing.t < SF.white && guard++ < 3000) g.update(dt);
  assert(g.surfacing.music === true, 'SF: the surface music starts as the white fades (at t ≥ white)');
  assert(g.surfacing.t - SF.white < dt, 'SF: the music crossed the fade boundary on the exact frame (no early start)');
  assert(g.surfacing.frozen === false, 'SF: mid-ceremony — not frozen yet');
  // 2) the empty field → the figures spawn at white+spawn (the render's gate)
  while (g.surfacing.t < spawnAt && guard++ < 3000) g.update(dt);
  assert(g.surfacing.t - spawnAt < dt, 'SF: the spawn beat crossed on the exact frame (zero-margin)');
  assert(g.surfacing.frozen === false, 'SF: the walk has just started — not frozen yet');
  // 3) the WALK → the scene freezes at exactly walkEnd
  while (g.surfacing.t < walkEnd && guard++ < 3000) g.update(dt);
  assert(g.surfacing.frozen === true, 'SF: the walk ends → the scene freezes (at t ≥ walkEnd)');
  assert(g.surfacing.t - walkEnd < dt, 'SF: the freeze crossed on the exact frame (zero-margin)');
  assert(g.mode === 'surfacing', 'SF: the hold — still surfacing, not gameover yet');
  assert(Math.abs(g.time - t0) < 1e-6, `SF: the run's TIME is frozen for the whole clip (stays ${t0})`);
  // 4) the HOLD → the run ends at exactly walkEnd+hold, SAME payload as before
  while (g.mode === 'surfacing' && guard++ < 3000) g.update(dt);
  assert(g.mode === 'gameover', 'SF: after the hold the run ends (mode=gameover)');
  assert(g.surfacing.t - finalT < dt, 'SF: the finalize crossed on the exact frame (zero-margin)');
  assert(g.surfaced === true, 'SF: the run is marked surfaced');
  assert(ev.gameover && ev.gameover.surfaced === true && ev.gameover.cause === 'surfaced', 'SF: the gameover payload carries surfaced:true / cause=surfaced');
  assert(ev.gameover.depth === 20, 'SF: the surfaced run records its depth');
  // no card, no echo → neither companion walks
  const { g: g2 } = makeGame();
  g2.start();
  g2.surface();
  assert(g2.surfacing.hasFriend === false && g2.surfacing.hasEcho === false, 'SF: no card + no echo → the walk is solo');
  console.log(`SF b59.174 the surface ceremony | white ${SF.white} → fade ${SF.fade} (music in) → spawn ${SF.spawn} → walk ${SF.walk} → hold ${SF.hold} (total ${finalT}s) — boundaries exact, friend/echo flags, time frozen, same gameover payload — all asserted`);
}

// --- ST: b60.1 THE STRESS BENCH (debug menu door, player: "stress test
// mode — all mutations + the Simulacrum depth card, depth 20, the Warden
// never spawns, the player is invincible, no save-data load or save") ---
// A benchmark run: d20's spawn/health table held at the top of the rate
// ramp, every card at max through the REAL pick paths, the Warden gated
// (and with it the portals — they open on a Warden's death), and every
// death path a no-op that heals. The bench must not leak into the next
// run: quitRun's reset clears the flag, and a fresh start() is a normal run.
{
  const { g, ev } = makeGame();
  g.startStress();
  assert(g.stressMode === true, 'ST: startStress arms the bench');
  assert(g.mode === 'playing', 'ST: the bench is a live run (mode=playing)');
  assert(g.depth === 20 && g.theme === 'mecha', 'ST: depth 20 in the 20-roadmap last world (mecha)');
  const d20 = depthScale(20);
  assert(g.depthScale.hp === d20.hp && g.depthScale.dmg === d20.dmg && g.depthScale.speed === d20.speed, 'ST: the d20 spawn/health/speed table is live (recomputed at depth 20)');
  for (const m of MUTATIONS) assert((g.mutCount[m.id] || 0) === m.max, `ST: ${m.id} is at its max (${m.max})`);
  assert(g.player.stats.simulacrum === 1, 'ST: the Simulacrum deep card is held');
  assert(g.player.echo && g.player.echo.alive === true, 'ST: the echo body is up (the card applied for real)');
  // the sim runs the bench: d20 pressure at the top of the ramp, no Warden,
  // no portals (they open on a Warden's death — there is none), depth holds.
  const dt = 1 / 60;
  for (let i = 0; i < 1200; i++) {
    scriptedInput(g, i, i * dt);
    g.update(dt);
  }
  assert(g.mode === 'playing', 'ST: after 20s of d20 field the bench is still running');
  assert(g.depth === 20, 'ST: the depth holds at 20 (no portals — nothing to descend through)');
  assert(g.portals.length === 0, 'ST: no portals (they open on a Warden death, and no Warden comes)');
  assert(!g.bossAlive() && ev.boss === 0, 'ST: the Warden never spawns (the director gate)');
  assert(g.depthTimer >= CFG.depth.every - dt, 'ST: the clock is pinned at the top of the rate ramp (t = 1, the densest spawn rate)');
  assert(g.enemies.length > 0, 'ST: the field IS spawning (the bench is a load, not an empty room)');
  // invincible: a LETHAL hit heals the body instead of falling, and die() —
  // even the debug panel's forced quit — is a no-op on the bench.
  const p = g.player;
  p.invuln = 0;
  g.damagePlayer(1e9, null, false, 'test');
  assert(g.mode === 'playing' && p.hp === p.maxHp, 'ST: a lethal hit is a no-op that heals (the bar never empties)');
  if (p.echo && p.echo.alive) { p.echo.invuln = 0; g.damageBody(p.echo, 1e9, null, false, 'test'); }
  assert(g.mode === 'playing', 'ST: the echo is invincible too (the run can only leave by quit)');
  g.die('debug');
  assert(g.mode === 'playing' && p.hp === p.maxHp, 'ST: die() is a no-op on the bench (invincible — the door out is pause → QUIT)');
  // the bench retires nothing: quit clears the flag and the NEXT run is a
  // normal run (depth 1, neon, no bench gates) — the save-data isolation on
  // the sim side (main.js skips the auto-save/commit/gameover while the
  // flag stands).
  g.mode = 'paused';
  g.quitRun();
  assert(g.mode === 'title' && g.stressMode === false, 'ST: the quit-run reset clears the bench flag');
  g.start();
  assert(g.stressMode === false && g.depth === 1 && g.theme === 'neon' && g.player.maxHp === CFG.player.maxHp, 'ST: the next run is a normal run (no leak from the bench)');
  console.log('ST b60.1 the stress bench | d20 + full deck (every card at max via the real pick paths) + Simulacrum, Warden/portals gated, clock pinned at the top of the ramp, lethal hits and die() no-op, quit clears the flag — all asserted');
}

console.log(failures === 0 ? 'PASS ✅' : `FAIL ❌ (${failures} failure(s))`);
process.exit(failures === 0 ? 0 : 1);
