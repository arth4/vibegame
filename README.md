# DEEP DIMENSIONS

> **Twenty places. One small light.**

DEEP DIMENSIONS is a tiny neon arena roguelite (shipped as GLOWWORM through
round 45). You're a small light at the top of a 20-world descent — every depth
is a different place, with its own creatures and its own Warden. You steer, you
dash, and your light fights for you: feed on light, evolve, and see how many
dimensions deep you get. It's a small, static, no-backend browser game: open
it and play.

[▶ Play it](https://your-username.github.io/your-repo/) *(swap in your Pages URL)*

## How to play

- **Move** — `WASD` or arrow keys (8-way).
- **Dash** — `Space` or `Shift`. A short burst with brief invulnerability, on a
  cooldown. Dashing *through* creatures damages and scatters them.
- **Fight** — automatic. Your light fires at the nearest creature; you never aim.
  Your only jobs are **positioning** and **when to dash**.
- **Feed & evolve** — kills drop light-motes. Collect them to level up; on each
  level-up the world freezes and you pick one of three **mutations**.
- **Your light is fuel** — your glow decays constantly; kills and motes feed it.
  The halo around you *is* the meter. When it fails you fade to **dim**: you
  heal, the swarm loses you, and the Warden goes blind and sweeps the dark
  until it finds you — but your light strikes weaker while you're unlit. Feed
  the glow back and you **flare**: a burst of light that scatters the swarm
  and snaps it back to you.
- **The beacon** — chain kills without getting hit to build a **beacon**: your
  glow swells, your damage rises, your score climbs. One hit breaks it.
- **The Warden** — every 90 seconds the depth rises and a **Warden** appears.
  The cave falls quiet, you focus the boss, and when it dies the whole field
  bursts into light. Survive as long as you can.
- **The deck** — every level-up you pick one of twenty mutation cards, all
  available from your first run. Cards you already own are nudged (1.5×
  weight), so your build leans toward coherence instead of spinning its wheels.

**Pause** `P`/`Esc` (or the pause button on touch) · **Mute** `M` · **Pick a
mutation** click or `1`/`2`/`3`. **Start / retry** — click anywhere, tap, or
press `Enter`.

**On a phone**: the left half of the screen is a virtual stick, and the right
half is the dash zone — tap anywhere there to dash (a faint arc shows the
cooldown). Plus a pause button. Portrait works; landscape reads best. A
**FULLSCREEN** button on the title, game-over and pause screens puts an
Android phone into **landscape fullscreen** — browser bar hidden, screen
locked landscape (the orientation lock is only legal while in fullscreen,
so it's applied right after entry; released on exit). The fullscreen
viewport jump some Androids do (page re-scales bigger) is countered by
pinning the layout viewport to its pre-fullscreen size, and the camera
zoom can only ever zoom out from the first view. iOS Safari doesn't allow
web pages to go fullscreen, so the button hides itself there and a gentle
rotate hint applies instead.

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
is a real fight that clears the field, the beacon is reachable, and a starved
player's light fails — the dim state, the blind Warden, and re-lighting all
behave):

```
node test/smoke.mjs
# -> A sitting-duck | died @~98s ...
#    B invincible   | depth=2 bosses=1 ...
#    C skilled      | maxConcurrent=~20 medianLevelGap=15s wardenFights=[13, 20]s ...
#    D glow         | starved dims, killers don't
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
  mutations.js       the 20 mutation cards (all available from run 1)
  render.js          canvas renderer (additive neon glow)
  audio.js           procedural WebAudio (music + SFX, no assets)
  ui.js              HUD, title, evolve cards, game-over
  input.js           keyboard + touch (virtual stick, dash pad)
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
