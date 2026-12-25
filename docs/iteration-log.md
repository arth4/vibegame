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
| R3 | FE + QA on R2 fixes | Applied FE 8.5 report: blind-Warden homing (skip-exploit closed, measured in D), dim/flare sounds, first-dim toast, Haste leash 2.8, 2.0s blind volley, beacon-ring conflict; applied QA minors: sx/sy init on lost (fresh spawns while dim no longer vanish), STRAND tap no longer starts a run, loadInt clamp. 3/3 clean. Design doc synced. | |
| R4 | FE (9.0) + QA on R3 fixes | FE: dim-fight locked at 481s (no glow income while blind); QA: same lock + sweep-audio spam. Fix: blind Warden stirs the dark (2 motes/3s on its orbit) → re-light loop works mid-fight; measured 70-118s, relight 2-31s. Quiet 'search' cue, corrected leash comment, toast cost-clause. `d5aeb96`→R4 commit. Next review: density (16-18/120 peaks) + dim-fight verification | |
| R5 | FE 9.5 + Designer: density + late game | Shipped: intervalFloor 0.25, calm 2.5, rate-driven batch, exponential Warden hp (5000×1.5^d — linear can't beat multiplicative; 12-min probe: fights grow 22→52s at d7, one bot dies @352s), camera zoom-out inversion fixed (phone now actually zooms out), cadence-skip documented. 12-min measured + smoke 3/3. | |
| R6 | Art Director + Audio Designer: presence of new systems | | |
| R6 | Full QA recheck + FE re-score | | |
| R7 | Convergence: fix remaining, full test, DoD | | |
