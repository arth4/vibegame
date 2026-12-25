# GLOWWORM

> **Feed. Glow. Survive.**

GLOWWORM is a tiny neon arena roguelite. You're a bioluminescent glowworm in a
lightless cavern. You steer, you dash, and your light fights for you — feed on
light, evolve your glow, and survive the deep. It's a small, static, no-backend
browser game: open it and play.

[▶ Play it](https://your-username.github.io/your-repo/) *(swap in your Pages URL)*

## How to play

- **Move** — `WASD` or arrow keys (8-way).
- **Dash** — `Space` or `Shift`. A short burst with brief invulnerability, on a
  cooldown. Dashing *through* creatures damages and scatters them.
- **Fight** — automatic. Your light fires at the nearest creature; you never aim.
  Your only jobs are **positioning** and **when to dash**.
- **Feed & evolve** — kills drop light-motes. Collect them to level up; on each
  level-up the world freezes and you pick one of three **mutations**.
- **The beacon** — chain kills without getting hit to build a **beacon**: your
  glow swells, your damage rises, your score climbs. One hit breaks it.
- **The Warden** — every 90 seconds the depth rises and a **Warden** appears.
  The cave falls quiet, you focus the boss, and when it dies the whole field
  bursts into light. Survive as long as you can.

**Pause** `P`/`Esc` · **Mute** `M` · **Pick a mutation** click or `1`/`2`/`3`.
**Start / retry** — click anywhere or press `Enter`.

## Run it

It's a static site — no build step, no dependencies.

```
# just open the entry point
# index.html
```

Or serve it locally (any static server):

```
python -m http.server 8000     # then open http://localhost:8000
# or: npx serve .
```

## Run the tests

The core simulation is written to run headless in Node, so gameplay logic is
verified without a browser. It checks the roguelite loop works *and* measures
key fun properties (the field stays a horde, evolves keep arriving, the Warden
is a real fight that clears the field, and the beacon is reachable):

```
node test/smoke.mjs
# -> A sitting-duck | died @~108s ...
#    B invincible   | depth=2 bosses=1 ...
#    C skilled      | maxConcurrent=17 medianLevelGap=18s wardenFights=[17, 28]s ...
#    PASS ✅
```

## Deploy to GitHub Pages

The site is fully static (HTML + CSS + ES modules + procedural audio/graphics —
no backend, no CDN, no image or audio files). To publish:

1. Push this repo to GitHub.
2. **Settings → Pages → Build and deployment**: set *Source* to **Deploy from a
   branch**, branch **`main`**, folder **`/ (root)`**.
3. Save. Your game is live at `https://<you>.github.io/<repo>/` within a minute.

(If you keep game files in a subfolder instead, point Pages at that folder.)

## Project structure

```
index.html           entry point
css/style.css        all UI styling
js/
  main.js            bootstrap + game loop + localStorage
  game.js            the simulation (movement, combat, beacon, Warden heartbeat)
  entities.js        creatures, projectiles, light-motes, particles
  director.js        spawning, difficulty, the Warden cadence
  mutations.js       the 14 evolution cards
  render.js          canvas renderer (additive neon glow)
  audio.js           procedural WebAudio (music + SFX, no assets)
  ui.js              HUD, title, evolve cards, game-over
  input.js           keyboard
  config.js          all tuning in one place
test/smoke.mjs       headless gameplay test (Node)
docs/                design + art direction
AGENTS.md            how the project is built (the studio process)
```

## Built as a committee

This game was developed by a small multi-agent studio — design, gameplay, art,
and audio built in parallel, with a **Fun Evaluator** (whose verdict is
paramount) and a **QA Engineer** reviewing at every milestone. See
[AGENTS.md](AGENTS.md) for how it works.
