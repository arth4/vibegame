# GLOWWORM — Iteration Log (Round 3+)

User brief (2026-12-26): continue the studio loop. New mandates:
1. **Phone controls** — playable with touch.
2. **Novelty** — must feel truly novel, not a generic auto-shooter arena roguelite.
3. **Replayability** — a reason to play run after run.
4. **Process** — at least 7 review→implement rounds. Agents bring new
   suggestions too (not just bug lists); the Creative Director follows them
   with discretion.

| Round | Review | Decisions | Commits |
|---|---|---|---|
| R1 | FE fresh-eyes + Designer (pending) | FE: phone can't see arena; glow is aesthetic-only; replayability nil. Ship: touch controls (`c527163`), phone visibility package (`59ccf70`: viewScale zoom-out, Warden edge chevron, telegraph edge-flash, full charge path, thumb-safe dash bar, rotate hint). Next: novelty (glow as vision) + replay (Lumen + seeded pool) once Designer lands | |
| R2 | FE + Designer on novelty hook #1 | Shipped: Glow (light=fuel, dim/flare, Warden blind-sweep, drift/re-acquire), Lumens (score/150 → 8 locked card unlocks, STRAND panel), phone surfaces (analog stick, tap-dash, pinned boss bar, pause btn, telegraph line, HUD declutter). `33ed95d`. Review → | |
| R3 | FE + QA on R2 fixes | Applied FE 8.5 report: blind-Warden homing (skip-exploit closed, measured in D), dim/flare sounds, first-dim toast, Haste leash 2.8, 2.0s blind volley, beacon-ring conflict; applied QA minors: sx/sy init on lost (fresh spawns while dim no longer vanish), STRAND tap no longer starts a run, loadInt clamp. 3/3 clean. Design doc synced. | `d5aeb96` |
| R4 | FE (9.0) + QA on R3 fixes | FE: dim-fight locked at 481s (no glow income while blind); QA: same lock + sweep-audio spam. Fix: blind Warden stirs the dark (2 motes/3s on its orbit) → re-light loop works mid-fight; measured 70-118s, relight 2-31s. Quiet 'search' cue, corrected leash comment, toast cost-clause. Next review: density (16-18/120 peaks) + dim-fight verification | `7be83dd` |
| R5 | FE 9.5 + Designer: density + late game | Shipped: intervalFloor 0.25, calm 2.5, rate-driven batch, exponential Warden hp (5000×1.5^d — linear can't beat multiplicative; 12-min probe: fights grow 22→52s at d7, one bot dies @352s), camera zoom-out inversion fixed (phone now actually zooms out), cadence-skip documented. 12-min measured + smoke 3/3. | `17bcf32` |
| R6 | Art Director + Audio Designer: presence of the identity states | Art (3 MUSTs + NICEs): dim gets a visual identity (amber→cold-ghost lerp over 300 ms, ~5 lines + dimT in sim), blind Warden readable (dark-maroon tint, orbit arc, last-sight volley marker), boss bar clears HP bar on phones, flare upgraded (0.09s hitstop, expanding cream ring), breathing dim vignette, beacon HUD dims with you, Warden inner glow de-creamed, title shows touch controls. Audio (2 MUSTs + NICEs): 'dim' re-pitched so it can't be confused with 'hurt' (slow onset, 26Hz floor, no noise), flare owns its frame (660-3136Hz cascade over the thock band), whole music bed darkens while dim (140Hz lowpass, 1.2s flare swell), two-level blind search cue (far groan vs near double-pulse when the spore ring can reach you), boss phase (73 BPM heartbeat, plucks held), 'kill' throttled like shoot/pick, fresh runs start with a clean bed. Smoke 3/3. (README sync `71bf2e7`.) | R6 commit |
| R7 | Full QA recheck + FE re-score (9.8) | FE signed off FUN; found one proven defect: the boss phase's 'breath' (darkened pad + gain) was clobbered by same-frame setIntensity ('boss' then 'depth' in director.js) — fixed by making setIntensity/setDim boss-cap-aware (mock-AudioContext probe: 4/4 state-ordering checks). Applied the two playtest amplitude hedges (ghost target #8fa3bd→#a9bad6, orbit arc 0.22→0.35) since no human playtest happens before the user sees the build. Card pool: do NOT consolidate (FE verdict). Build-identity visual: deferred to 1.1 (beacon-ring tint, not body). QA: **stable-with-minors** — 4× smoke green, dimT/flareRing/hitstop/blind-flare all probed clean, 600s real-HP runs NaN-free; one MINOR (stopMusic teardown race can silence a fast-retry run's pad) + two bounded NOTES (summons bypass maxConcurrent; flareRing never resets — cosmetic, guarded). | R7 commit |
| R8 | Convergence: QA minor + final pass | Fixed the stopMusic race (identity guard on the 1500ms teardown: a one-tap retry's fresh bed is no longer nulled by the old run's timer); capped both Warden summon paths against maxConcurrent (the 120 cap is now the cap — QA's 192-enemy stall case is closed). flareRing non-reset left as-is (cosmetic, render guards it). Final pass: syntax + clobber-probe 4/4 + smoke 3/3. See Definition of Done below. | R8 commit |

## Definition of Done (R8 — all true)

- **Fun** — the Fun Evaluator has seen every system as it ships and signs off: **9.8/10** (R7). Its two residual items (playtest perception ×2) were hedged in R7.
- **Stable** — QA verdict stable-with-minors (R7); the one MINOR (audio teardown race) and the unbounded-summon NOTE are fixed in R8. `node test/smoke.mjs` passes (4/4 by QA in R7, 3/3 in R8). 600s real-HP runs NaN-free.
- **Complete** — the full loop works: title → play → evolve (pick mutations) → death → game-over with stats + best + Lumens → one-tap retry (verified across R2–R7 probes, incl. the STRAND purchase flow and the fast-retry audio race).
- **Deployable** — pure static site: no backend, no build step, no CDNs, no image/audio assets (all procedural). Every import resolves; `index.html` references only local files (checked R7). System fonts.
- **Committed** — every round committed with what changed and the fun rationale (`c527163` … R8).

**Carried to 1.1 (deliberate, logged):** build-identity visual (tint the beacon ring toward the dominant mutation stack), a 150 ms "swallowed" lerp on the dim-mid-charge snap, and a pain-escalation on chained hits. None are fun-critical per the Fun Evaluator.
