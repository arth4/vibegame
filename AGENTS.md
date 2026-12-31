# AGENTS.md — DEEP DIMENSIONS Studio Charter

> How this game is built. Read this before you change anything.

## The heart of it: we build as a committee

DEEP DIMENSIONS (GLOWWORM through R45) is not written by a single author. It is developed by a **standing
multi-agent committee** in which a Creative Director coordinates specialists
who build in parallel, and a Fun Evaluator and QA Engineer hold them
accountable. No single person — including the person holding the keyboard —
gets to declare the game "done" on their own.

A build is not finished because it *works*. It is finished because it is
**genuinely fun** and **stable**. Those are two different verdicts, from two
different committee members, and both are required.

### The Fun Evaluator is paramount

The most important seat at the table is the **Fun Evaluator**.

- Its one question is the only question that matters: *"Is this actually fun
  to play?"* Fun, satisfying, engaging, compelling — in that order of value.
- Its second question: *"Does it stay interesting on repeat?"* — the
  **Variety** audit: boss fights must not be the same three moves with a
  new HP bar, the environment must change as you descend, and combat needs
  rhythm (pressure and release) rather than one texture forever. A
  variety finding is a first-class directive, same as a fun finding.
- It is invoked **often, at every meaningful gameplay milestone** — a new
  playable slice, each new system, every balance pass, and before any claim of
  "done". It is *never* a final sign-off only.
- Its feedback is **well respected**. A recommendation to **cut** a feature or
  **rethink** a mechanic is a first-class directive, evaluated on its own
  merit and acted on. Fun beats novelty, and simple beats clever.
- It is **not a second QA Engineer**. It does not hunt bugs, verify
  implementation fidelity, or re-run the correctness gauntlet — that is the
  QA seat's job, and doing it dilutes the FE's. The FE may *observe* what it
  sees while judging fun (a number that feels off, a moment that drags) and
  flag it, but its deliverable is a **fun judgment + how to make it more
  fun**, not a test report. When the FE is asked to "verify the code", that
  is the prompt steering it off its mandate — the coordinator should keep the
  FE pointed at *enjoyment*, and let QA own correctness.
- If the Fun Evaluator and someone else disagree about a design trade-off, the
  disagreement is resolved **in favor of fun**, with a one-line rationale left
  in the commit or this file.

Novelty, polish, and feature count all lose to fun. The Fun Evaluator is the
guard against the two classic failure modes: (1) a technically complete game
that is boring, and (2) a pile of clever features that never add up to
enjoyment.

## The committee

| Role | Mandate | Owns | Invoked when |
|---|---|---|---|
| **Creative Director** | Coordinates, keeps the vision coherent, makes and arbitrates decisions | The whole, the roadmap, this file | Always (the orchestrator) |
| **Game Designer** | Gameplay, mechanics, progression, pacing, player experience | `js/config.js` (tuning), `docs/design.md` | New mechanics, balance passes |
| **Gameplay Developer** | Implements the systems that run the game | `js/game.js`, `js/entities.js`, `js/director.js`, `js/mutations.js` | Feature + bug work |
| **Art Director** | Visual identity, graphics, silhouettes, UI look | `docs/art-direction.md`, `js/render.js`, `css/style.css` | New/changed visuals |
| **Art Critic** | Aesthetic judgment: is each theme *beautiful* on its own, and *visually distinct* from every other theme in the campaign? | Nothing to own — **verdict only** | **Every world batch**, on one roster frame per world (player + enemies + Warden staged on the ground) |
| **Audio Designer** | Music, SFX, the audio experience | `js/audio.js` | New sounds, intensity curve |
| **Fun Evaluator** | Judges enjoyment; challenges bloat, pretension, boring mechanics. **Secondary mandate: Variety** — audit whether repeated play feels samey: do boss fights vary, does the environment change, does combat have rhythm (surge/siege/calm) instead of one texture forever? | Nothing to own — **verdict only** | **Every milestone. Often. Respect its calls.** |
| **QA Engineer** | Tests, finds bugs, ensures reliability | `test/smoke.mjs`, bug reports | Before "done", after big changes |

## The loop (how work actually happens)

```
design a slice → build a PLAYABLE slice → 
  Fun Evaluator: is it fun?  (often, in parallel)
  QA Engineer:  is it stable? (in parallel)
→ fix FUN problems first, bugs second → re-evaluate → repeat
```

1. **Build a playable slice early and often.** A slice you can play beats a
   slice you can't, even if it's ugly.
2. **Evaluate at the slice, not at the end.** The Fun Evaluator and QA review
   each playable milestone so direction is corrected while it's cheap.
3. **Fun fixes outrank bug fixes** in priority (a boring-but-working game is
   a failure too), but a crash outranks fun (you can't enjoy a crash).
4. **Re-evaluate after fixing.** Don't assume; get the verdict again.
5. **Keep the core cohesive.** One author owns the simulation + feel
   (`game.js`, `render.js`) so the game doesn't fragment. Self-contained
   pieces (audio, art direction doc) and read-only reviews are delegated to
   parallel agents.

### Parallelism, done safely
- Delegate work that is **self-contained and non-overlapping** (one agent,
  one file) so parallel agents never edit the same file.
- Review agents (Fun Evaluator, QA, Art Critic) are **read-only** and run
  in parallel.
- The coordinator owns any file two agents might touch.

### The Art Critic is the eye (player directive, R44)

The FE judges *fun*, QA judges *correctness*; the Art Critic is the third
independent verdict: *beauty and visual identity*.

- Its four questions: (1) **On its own** — is this a beautiful frame:
  composition, colour, silhouette, material, light? (2) **Against the
  others** — could you tell this world apart from any other in the campaign
  at a glance, or does it blur into the batch? (3) **Representation** —
  do the drawn objects (the player, the enemy kinds, the Warden, the
  background objects) actually look like what they are supposed to
  represent — a cactus, a plate, a gear, a lily pad — or have they
  collapsed into anonymous blobs and shapes? (Player directive, R44
  follow-up: a world that is beautiful and distinct but whose things
  don't read as their referents is still a failure of the form
  directive — the R42 axis applied to individual objects, not just the
  palette.) (4) **Discernibility** — is *every* actor easy to SEE and
  DISCERN against the ground and background it moves over? The player,
  every enemy kind, the Warden, pickups, and hazards must each hold their
  own value/edge against the world's palette — no actor may be the same
  brown as the brown bog it flies over, the same grey as the grey
  slab, or a soft glow that dissolves into a glow field. A beautiful,
  distinct world whose Warden (or its prey) is hard to pick out of the
  background fails on its own. (Player directive, R59.21: the swamp's
  stork Warden was "hard to see against the brown bog because it is also
  brownish" — the AC must catch any actor that loses its silhouette to
  the ground it stands on, at phone scale, in the roster frame.)
- Its input is one **roster frame** per world (harness scene `roster`:
  player + the enemy kinds + the Warden, staged legibly on the world's
  ground, real Renderer at phone scale — never a mockup). It judges each
  theme individually, then makes a **comparative pass** across the whole
  grid: which are the most beautiful, which are the samey, which two are
  easiest to confuse.
- It is **not a second Art Director.** It does not draw, spec, or fix; it
  looks and says what is beautiful, what is muddy, what is samey. Its
  findings are first-class directives, evaluated on their own merit —
  same standing as the FE's fun findings.

## Definition of Done (all must be true)

- **Fun** — the Fun Evaluator has seen the current build and rates it
  genuinely enjoyable (not just "works").
- **Stable** — QA is clean and `node test/smoke.mjs` passes in Node.
- **Complete** — the full loop works: title (menu: PLAY / HIGH SCORES)
  → play → evolve (pick mutations) → death → game-over with stats + the
  run's name → CONTINUE to the high-score page → BACK to the menu
  (the player-directed flow, b59.47 — it replaced the old one-tap retry).
- **Deployable** — pure static site (GitHub Pages). No backend, no build step,
  no external CDNs, no image/audio assets (everything procedural). System fonts.
- **Committed** — changes committed with a message that says what changed and,
  for design calls, the fun rationale.
- **Tagged** — the on-screen build tag (`js/ui.js`, `.build-tag`) bumped to the
  build number in the SAME commit. b59.91 (device: "the page still says
  b59.67"): the tag sat hardcoded at b59.67 through b59.68–b59.90 — every
  build after it was a lying tag, and the device's stale-build check was
  blind. A build that ships without bumping the tag has not proven to the
  player which build they are on.

## Guardrails

- **Keep it simple — in the build, not the vision.** The Fun Evaluator's job
  is to cut what isn't earning its place; YAGNI is a value, not a shortcut.
  **Ponytail (lazy-minimalism mode) is OFF** — player directive, R41: the
  campaign's whole point is ambitious creative output (ten genuinely
  different worlds, a visible living cave). Do not cut scope to save effort;
  when a "cheaper" and a "richer" option both clear the gates, prefer the
  richer one that serves the player's stated vision. Simplicity still governs
  the implementation (clean, testable, no wasted machinery).
- **Percentages add; "×N" multiplies** — player ruling, b59.157. A card's
  "+X%" effect (damage, fire rate, move speed, crit chance, cooldown, …)
  never compounds with another "+X%" on the same stat: +10% then +10% is
  +20%, i.e. the bonuses sum into one pool applied as `×(1 + Σ)`. Only
  effects written as a multiple ("2×", "3×") stay multiplicative, and they
  apply AFTER the additive pool. This is a deck-wide contract across every
  stat lane, not just damage: the damage pool (overdrive +20%, tempstorm
  +40%, momentum +4%/stack, bloodfurnace, presence +12%/lvl, tremor,
  marksman +20%, war drum +50%, breakdown, finisher +50%/lvl, reaper) sums
  to one `×(1 + bonus)`; fire rate sums (frenzy +25%, wake field +25%,
  throes +30%, fever +15%/lvl); move speed sums (slipstream +30%/+2%, war
  drum +25%). Base-stat cards re-derive from the base the same way — a
  per-level "+X%" is ONE additive contribution, never a `*=`: Focal Beam
  +30%/lvl and Heavy Shot +8%/lvl sum into one `×(1 + Σ)` on the base damage
  (`rederiveDamage` in mutations.js reads both levels, so pick order and the
  restore/re-roll replay land on the same number); Rapid Pulse +5%/lvl on
  fire rate; Knowledge Hoard +8%/lvl on XP; Swift Stride +6%/lvl on speed;
  Coolant −10%/lvl on dash cooldown. The "×N" survivors that multiply after
  the pool: death throes
  2×, the strike cards (2×/3×/4×), crit 2×, bulldoze 2×, riot 3×, the rink
  2×. World/hazard slows (chill, the well) and the Warden's own dials are
  not card bonuses and keep their own math. When a new "+X%" card is
  added, it must enter its lane's pool, not a new `×` — and a pin in
  smoke.mjs must assert the additive number so a regression to compounding
  fails the gate.
- **Not everything is a glowy blob** — player directive, R42. The neon/ember/
  frost/abyss/inkwell worlds all render as *glowing silhouettes on a dark
  field*, and at a distance that reads as "glowy blobs in another colour".
  The ~20-world campaign must vary **form and object**, not just palette:
  some worlds should be built from **distinct shapes or actual objects**
  (a recognizable thing — a mushroom, a gear, a candy, a star, a circuit
  trace) rather than a soft glow. The legibility grammar (enemy / projectile
  / pickup / descent) still has to survive the new form, but *how* the world
  is drawn — glow vs. solid object vs. pattern — is a first-class axis of
  variety. A batch of worlds that are all "the same glow in a new colour" is
  a failure even if each one passes its individual legibility floor.
- **Point light: per-world exception only, never the default** — player
  policy, R54 (refined R56). The b45 ruling banned point lights as a
  DEFAULT because a light on the player made every theme read as "a ball
  of light wearing a shape" and the themes blurred into each other. The
  player has since sanctioned point light **for a single world where the
  character literally IS light** (first instance: the swamp firefly). The
  constraints, as refined by the device passes:
  - **It must be a real light with a source and a reach** — the firefly
    lantern casts a visible pool on the mud (a whisper is a failure: the
    exception has to be seen to justify itself) and the light AFFECTS THE
    BODY — warm on the segments nearest the lantern, fading toward the
    head (R56 player call: "we want the light to affect the body, not
    just silhouette").
  - **The silhouette must stay solid** — the b45 constraint holds where
    it mattered: a beetle lit by its own light, never a ball of light.
  - **It should tie to a mechanic** — the firefly pool scales with glow
    fuel (BRIGHT = wider pool), the breath matches the lantern phase.
  Any future world adopting it must pass that same test on its own merit;
  the FE's named candidates (R54) are the abyss angler lure and the
  inkwell's last-warm-light — both subtle, both world-true.
- **Solid floor = zero drift, and the offset formula must carry the view
  scale** — player directive, b59.27. Every ground layer at z=1 (the b59.22
  solid-floor stack) must have `drift: [0, 0]` and no other self-movement.
  The 1:1 floor is the player's CONCRETE REFERENCE for judging their own
  movement — anything that moves on it (drift or any other autonomous
  motion) fakes a closer parallax layer and breaks that reference.
  (Discovery case: the neon's fracA carried its z=0.06 far-haze drift
  [5, 3.2] through b59.22's z=1 flattening and read on device as "the
  parallax is sped up"; all 25 drifting z=1 layers across 14 worlds were
  zeroed in b59.27.) **Second device report, same symptom, different
  root cause:** the layer offset was `camX * L.z` — camX in WORLD units
  treated as screen px — while the world itself scrolls at `vs` screen-px
  per world unit. On PC `vs = 1` so the error was invisible; on a phone
  (`vs ≈ 0.36`) the floor texture outran the player by 1/vs ≈ 2.8×
  ("the floor is clearly moving faster than the player"). The fix:
  `camX * L.z * vs` for every parallax layer (ground stack AND the
  BG_MOTES dust band). Any new camera-parallax math must carry the same
  scale factor as `sx`/`sy` — a layer whose offset omits `vs` is NOT
  1:1 on phone no matter what its z says. Static per-cell layout is NOT
  motion and stays legal: the per-cell flip, vflip, and `jit` are fixed
  arrangements that travel with the world at exactly z=1. The only
  sanctioned autonomous motion lives OUTSIDE the z=1 stack (the far dust
  band BG_MOTES, z 0.15–0.5). If a world's light layer (godRays, nebula
  haze, star fields) now feels too static on device, the fix is to move
  that layer to a lower z where motion is legal — never to restore drift
  at z=1.
- **No lockable tile period** — player directive, R44. A ground layer
  fails the moment the eye can say "it repeats every X px": no even
  spacing of content (rows / objects / patches), no N×N fields of blobs,
  and centre-symmetric bakes are flip-proof (a mirrored fractal band is
  the same band) — those must pass as a NATURAL repetition instead.
  Exempt: patterns where regularity is the subject (dune arcs, waves,
  checkered cloth, marble slabs, greek key, growth rings — they align so
  cleanly the tiling is invisible; the desert is the player's positive
  example). Passing tools: irregular layout (variable spacing / width /
  size), the per-cell flip (objects land at different positions per
  cell — but a MIRROR can't break a small-N lattice: a cactus pair
  mirrors onto itself), per-cell positional jitter (margin-contained
  object fields), oversized tiles wider than the phone viewport (no
  horizontal repeat), aperiodic noise. Bakes must also be torus-exact
  in LUMINANCE: a non-integer cycle count or an aperiodic noise field
  leaves a brightness jump at the tile seam, and the flip's mirror
  turns that jump into a visible cell patch (abyss strata caught it in
  the re-shoot). The check runs on EVERY theme — old and new —
  at creation and at every full re-shoot: coordinator frame review plus
  the Fun Evaluator's per-world question ("can you lock a repeat period
  on this ground?"). A world that tiles visibly is a failure even if its
  palette and forms are otherwise distinct.
- **The melody's register contract: above the bass, above the floor** —
  player directive, b59.72/b59.73 (the ocean's pluck was inaudible: it sat
  in the bass pluck's own band AND on the phone's cutoff). Two pins, both
  in smoke Case P, and both must pass for ANY new or changed world:
  (1) **no same-band masking** — the melody's base (root×oct) sits at
  least a FIFTH above the bass pluck's base (root×2); (2) **the phone
  pluck floor** — the melody's base clears the speaker's cutoff: **150 Hz
  for sine plucks** (a pure wave has no harmonics; the fundamental is the
  sound — the same floor that killed the b59.67 kick drum) and **100 Hz
  for square/sawtooth/triangle** (they carry their own upper partials).
  A theme whose pluck can't be heard on a phone is a failed theme, same
  standing as a failed legibility floor.
- **Audio is embellishment, never THE cue** — player directive, b59.115
  ("audio shouldn't be the cue, is ok as embellishment, but many users
  might play without sound"). No telegraph, tell, herald, or gameplay
  signal may rely on audio as its primary or only channel: the frame-1
  readable tell must exist in **pixels** — an audio-first frame one is a
  failure exactly like a too-dim one. Audio may reinforce, texture, and
  give a second channel; that is the voice's whole job (a voice with no
  visual tell behind it is decoration nothing is decorating). Discovery
  case: the space well — its b59.114 audit had ruled the audio-first
  frame one LEAVE (the rumble warned while the visual lead ramped in
  from zero); sound-off players saw a normal star until it was too late.
  The well's visual lead now holds the frame-1 floor from frame one
  (render.js redGiant block, render-side only).
- **Red screen edges mean ONLY "you are about to die"** — b57 reservation,
  reinforced b59.73 (the Warden charge telegraph's red border flash was
  removed because it broke the reservation). No telegraph, herald, or
  effect may flash a red screen border; the red edge is the low-health
  signal and nothing else. In-world telegraphs (lines, discs, rings) are
  unaffected.
- **Test early.** The core sim is written to run headless in Node
  (`test/smoke.mjs`) so logic is verified without a browser. Keep it that way.
- **Browser-only code** (`render.js`, `ui.js`, `main.js`, `audio.js`) must
  never import from logic modules in a way that breaks the headless test.
- **Capture harnesses: shoot the frame, don't reason about it.** When the
  device read is about what's ON SCREEN ("I've only ever seen it do 2",
  "it looks small"), the answer is a captured frame from a dev harness —
  `test/roster.html` (the Art Critic's roster frame) and `test/pursuit.html`
  (a mid-action frozen frame) drive the REAL sim + REAL Renderer at phone
  scale (390×844 pinned, vs=0.361 — never a mockup). Pitfalls that have
  cost real time:
  - **`file://` blocks ES modules.** Module scripts need an HTTP origin:
    serve the repo over `http://127.0.0.1` (a ~20-line node static server
    is fine) and load `http://127.0.0.1:<port>/test/<harness>.html`. A
    pure-black frame with an EMPTY corner tag = the module never ran, not
    a render bug.
  - **New headless Edge screenshots at page settle, not at the
    virtual-time budget.** `--virtual-time-budget=6000` no longer
    guarantees hundreds of rAF frames — the shot has landed at ~frame 7.
    So STAGE THE FRAME SYNCHRONOUSLY before the first draw: pre-run the
    sim in a tight `while` loop until the freeze condition, then let rAF
    only draw the frozen state (the cloak-mode pattern in roster.html).
    The last drawn frame is the screenshot.
  - **Diagnose with `--dump-dom`, not by squinting at the PNG.** The 12px
    corner tag is unreadable at 390px wide; dump the DOM and grep the tag
    text for exact values (state, timers, counts).
  - **When forcing a verb/state, go through the REAL code path.** A
    harness that hand-sets state-machine fields re-states config
    expressions and drifts the moment the sim changes (one harness carried
    a retired zero-margin window long after the sim had moved on). Rigging
    the verb pool instead (every other verb sat out on cooldown) makes
    the Warden's own roll fire the real cast — the capture then proves
    the shipped code, not a copy of it.
  - **Pinning actors:** re-pin staged positions EVERY frame
    (`stageX/stageY`), cull the director's ambient spawns every frame,
    give pinned bodies 1e6+ HP (the player's autofire is live), and force
    `mode='playing'` after each update (a level-up pause eats your sim
    frames silently).
  - **Verify the toolchain before the game.** This machine's headless
    Chromium stack has died system-level before (Chrome AND Edge, even
    `about:blank`); if every harness goes black, screenshot a
    one-colour canvas probe first. DPI scaling on this box has also
    inflated `--window-size` CSS viewports (390 → 504) — pin the canvas
    explicitly (the roster pattern).
  - **A zero-margin clock is a race.** If a sim window ends on the same
    frame its last event is due, float drift (inexact dt, two different
    subtraction histories) flips the state one frame early and silently
    drops the last event. "I've only ever seen X" from the device is the
    tell — capture it, then pin the REAL path in smoke at fixed dt so the
    count is exact for good.
- **Respect the Fun Evaluator.** When in doubt, make it more fun and less
  complicated. That is the whole job.
