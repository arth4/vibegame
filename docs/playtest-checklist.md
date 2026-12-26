# Phone playtest — b33

**Before anything else:** confirm the build tag in the corner says **b33** (if it says
anything else, kill the tab and reload — you'd be testing an old build).

Phone: 720×1608 portrait/landscape. Every "fix" below is pre-cleared one-liners —
your answers decide what gets built next.

Yes/no is the answer on the perceptual questions — "no, I didn't notice" is a
valuable answer, not a blank. On the reach-dependent ones (depth 7, specific
cards), blank = "never reached it," which is also an answer.

## 1. The headline (R33): does the ring tell your build?

The kill-streak ring around you is no longer always gold. It cools — pale gold →
pale green → pale mint — as your build strays from a plain damage build, and a
Hollow/Black Feast/Flare Dash/Last Light in the bag pulls it cool *immediately*.

- [ ] **Can you FEEL the ring cool** as your build goes damage → sustain/defense/inversion? (Answer from run 2+ — run 1 is almost certainly your damage/gold baseline.) If it looks like the same gold to you → say so (fix: nudge the cool end's saturation/stroke weight).
- [ ] The next time Hollow Light is **offered**, take it — from that moment on, is the ring visibly *not-gold*? (If it still reads gold with Hollow in the bag → say so; the inversion floor is supposed to make it cool immediately.)

## 2. The depth-1 wall (R30 — the weakest beat at its teaching moment)

At ~49s of the first depth: five same-kind creatures arrive together. It is a
mote/dart pool (nothing tanky yet) — its job is "this is what a wave looks like."

- [ ] Does it read as an EVENT ("a wall"), or just "a few more spawned"? If "nothing" → we add a one-shot audio thud (pre-cleared; no UI).

## 3. The exhale (R30)

After every Warden dies: ~2.5s of total silence, then ~12s of half-rate spawns,
then pressure ramps back up over 20s, one wall mid-depth, sustained into the next boss.

- [ ] Does each post-boss stretch feel like a *breath* before the next build-up? If the whole depth still feels like one flat hum → tell us which part (breather too quiet / ramp too slow).

## 4. Warden archetypes (R28)

- [ ] **d4+ shockwave:** the 0.7s telegraph (ring + rising disc) — at phone scale, do you have a fair, readable moment to move before the ground ring? (If the disc is unreadable → say so.)
- [ ] **d7+ phase** *(only if you reach depth 7 — ~run-minute 10, so expect blanks on short runs):* dashed void ring, boss flickers untargetable ~1.2s — auto-fire stops hitting, **dash still cuts** (the dash IS the answer). Does it read as "evading," not "broken"?

## 5. The novel cards (R29)

You can only test a card while it's on offer — its next appearance is your
test window. Blank if it never appears.

- [ ] **Seed Dash — the #1 watch item:** after dashing, "did anything happen?" (seeds pull motes for 4-6s, warm gold). If it's invisible in practice → we make seeds EAT the motes for you (pre-cleared one-liner).
- [ ] **Flare Dash:** the big dash's ring (~200px) vs the damage it does — readable?
- [ ] **Hollow Light vs a blind Warden:** the designed loop is *hide dim → heal → eat the boss's own summoned motes → re-light into a flare*. If you ever fought a Warden while dimmed, did the loop ever click — or at least feel like a rhythm? (Observation only, no fix queued; "never saw it" is a valid answer.)
- [ ] **Re-light Fever:** can you keep yourself glowing forever with burst kills ("fever pinning")? If the chore stops being a chore → say so.
- (observation only, no fix queued) when the dark takes you mid-Warden-fight, the Warden should get *pulled* into its orbit, not teleport — if it looks like it jumped, say so.

## 6. Death means something (R32)

- [ ] The game-over line ("— swarmed by the husks", "— the Warden's shockwave", ...) — does it land as a small story beat, or read clunky? (Clunky → we rewrite the line; trivial.)
- (observation only, no fix queued) when a swarm is closing, the escalating shake/flash should read as "GET OUT" (chained hits hit up to 40% harder) — note it only if it stands out as too soft or too punishing. No feeling at all = a blank, which is the expected answer.

## 7. The environment (R27)

- [ ] Two faint fractal layers in the deep wall + the world's hue shifting as you descend (d1 unchanged). Invisible → knobs ready (`CFG.bg`: "noisy" 0.015 / "invisible" 0.04-0.03).

## 8. The whole 90s

- [ ] First 90s: first kills ~3s → first card ~15-25s → darts join ~40s → the wall ~49s → first Warden 90s. Any dead-air stretch?
- [ ] **Run 2 vs run 1** (answer after your second run, not the first): did run 2 feel different from run 1 *at any point*? If not — at what moment did it start feeling like "same as last run"? (This is the open question for the final round.)
